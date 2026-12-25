param(
    [ValidateSet('codex', 'claude', 'antigravity')][string]$Source,
    [string]$ConnectionFile
)

# Observer only: stdout/stderr stay empty for codex/claude, and strict minimal
# protojson is written for antigravity. Every path exits successfully.
# stdin must be decoded to obtain metadata; prompts, arguments, transcripts,
# credentials and response text are never inspected, logged, or transmitted.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'
$script:antigravityEvent = $null
$script:antigravityWritten = $false

function Write-AntigravityResponse {
    if ($Source -ne 'antigravity' -or $script:antigravityWritten) { return }
    $script:antigravityWritten = $true
    switch ($script:antigravityEvent) {
        'PreToolUse' { [Console]::Out.Write('{"decision":"allow"}') }
        'Stop' { [Console]::Out.Write('{"decision":"stop"}') }
        default { [Console]::Out.Write('{}') }
    }
}

function Get-Id([object]$Value) {
    if ($Value -is [string] -and $Value.Length -gt 0 -and $Value.Length -le 200) { return $Value }
    return $null
}

function Get-ToolIntent([string]$ToolName) {
    if (-not $ToolName) { return 'WORKING' }
    $name = $ToolName.ToLowerInvariant()
    switch -Regex ($name) {
        '(^|[._])(?:apply_patch|write|write_file|edit|edit_file|multiedit|notebookedit|bash|powershell|pwsh|exec_command|run_command|write_stdin|str_replace_editor)$' { return 'CODING' }
        '(^|[._])(?:read|read_file|view_file|read_image|view_image|glob|grep|list_directory|list_resources|read_mcp_resource)$' { return 'READING' }
        '(^|[._])(?:web_search|search_web|web_fetch|websearch|webfetch|search_query|browse)$' { return 'RESEARCHING' }
        default { return 'WORKING' }
    }
}

try {
    if (-not $Source -or -not $ConnectionFile -or -not [System.IO.File]::Exists($ConnectionFile)) { exit 0 }
    $connection = [System.IO.File]::ReadAllText($ConnectionFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $address = [Uri]$connection.endpoint
    if ($address.Scheme -ne 'http' -or $address.Host -ne '127.0.0.1' -or
        $address.AbsolutePath -ne '/events' -or $address.UserInfo -or $address.Query -or
        -not ($connection.token -is [string]) -or -not $connection.token) { exit 0 }

    # Always decode stdin as UTF-8 instead of the host OEM code page (e.g. CP936/GBK),
    # where multibyte characters immediately before '\' in JSON paths can swallow the escape.
    $stdinReader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8, $true)
    try { $rawPayload = $stdinReader.ReadToEnd() } finally { $stdinReader.Dispose() }
    if (-not $rawPayload) { Write-AntigravityResponse; exit 0 }
    $payload = $rawPayload | ConvertFrom-Json
    if ($Source -eq 'antigravity') {
        $script:antigravityEvent = $payload.hookEventName
        $sessionId = Get-Id $payload.conversationId
        if (-not $sessionId) { Write-AntigravityResponse; exit 0 }
        $turnId = $null
        $toolId = if ($payload.toolCall) { Get-Id $payload.toolCall.id } else { $null }
        $toolName = if ($payload.toolCall) { $payload.toolCall.name } else { $null }
        $eventName = $payload.hookEventName
    } else {
        $sessionId = Get-Id $payload.session_id
        if (-not $sessionId) { exit 0 }
        $agentId = Get-Id $payload.agent_id
        if ($agentId) {
            if ($Source -eq 'codex') { $sessionId = $agentId }
            else { $sessionId = "${sessionId}::agent:${agentId}" }
        }
        $turnId = Get-Id $payload.turn_id
        if (-not $turnId) { $turnId = Get-Id $payload.prompt_id }
        $toolId = Get-Id $payload.tool_use_id
        $toolName = $payload.tool_name
        $eventName = $payload.hook_event_name
    }
    $at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $events = [System.Collections.Generic.List[object]]::new()
    $baseEvent = @{ source = $Source; sessionId = $sessionId; at = $at; client = 'unknown' }
    if ($Source -eq 'claude') { $baseEvent.client = 'cli' }
    if ($turnId) { $baseEvent.turnId = $turnId }
    if ($toolId) { $baseEvent.toolId = $toolId }

    function Add-Event([string]$Kind, [string]$Intent) {
        $event = $baseEvent.Clone()
        $event.kind = $Kind
        if ($Intent) { $event.intent = $Intent }
        # Tool calls and turn completion have stable identities. Model retries,
        # notifications, and session resumes are independent occurrences.
        if (($toolId -and $Kind -in @('tool_start', 'tool_end', 'error')) -or
            ($turnId -and $Kind -in @('done', 'interrupt'))) {
            $event.eventId = "${eventName}:${turnId}:${toolId}:${Kind}"
        } else {
            $event.eventId = [Guid]::NewGuid().ToString('N')
        }
        $events.Add($event)
    }

    switch ($eventName) {
        'SessionStart' { Add-Event 'session_start' $null }
        'UserPromptSubmit' { Add-Event 'prompt' 'WORKING' }
        'PreInvocation' {
            if ($payload.invocationNum -eq 0) { Add-Event 'prompt' 'WORKING' }
            Add-Event 'model_start' 'THINKING'
        }
        'PostInvocation' { Add-Event 'model_end' $null }
        'PreModelRequest' { Add-Event 'model_start' 'WORKING' }
        'PostModelRequest' {
            Add-Event 'model_end' $null
            if ($payload.status -eq 'failed') { Add-Event 'error' 'ERROR' }
        }
        'PreToolUse' { Add-Event 'tool_start' (Get-ToolIntent $toolName) }
        'PostToolUse' {
            Add-Event 'tool_end' $null
            # Read only an explicit machine error flag, never output text.
            if ($Source -eq 'antigravity') {
                if ($payload.error) { Add-Event 'error' 'ERROR' }
            } elseif ($payload.tool_response -is [pscustomobject] -and
                ($payload.tool_response.isError -eq $true -or $payload.tool_response.is_error -eq $true)) {
                Add-Event 'error' 'ERROR'
            }
        }
        'PostToolUseFailure' {
            Add-Event 'tool_end' $null
            if ($payload.is_interrupt -ne $true) { Add-Event 'error' 'ERROR' }
        }
        'PermissionRequest' { Add-Event 'waiting' 'WAITING_USER' }
        'Notification' {
            if ($payload.notification_type -in @('permission_prompt', 'elicitation_dialog',
                'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale')) {
                Add-Event 'waiting' 'WAITING_USER'
            }
        }
        'SubagentStart' {
            if ($agentId) {
                # The parent turn id is not the child's turn id. This marker
                # spans the child's lifetime and is closed by SubagentStop.
                $baseEvent.Remove('turnId')
                Add-Event 'session_start' $null
                Add-Event 'prompt' 'WORKING'
            }
        }
        'SubagentStop' {
            if ($agentId) { Add-Event 'session_end' $null }
        }
        'Stop' {
            if ($Source -eq 'antigravity' -and $payload.terminationReason -eq 'ERROR') {
                Add-Event 'error' 'ERROR'
            }
            Add-Event 'done' $null
        }
        'StopFailure' { Add-Event 'error' 'ERROR'; Add-Event 'done' $null }
        'Interrupt' { Add-Event 'interrupt' $null }
        'SessionEnd' { Add-Event 'session_end' $null }
    }

    foreach ($event in $events) {
        $request = $null
        $response = $null
        $stream = $null
        try {
            $bytes = [System.Text.Encoding]::UTF8.GetBytes(($event | ConvertTo-Json -Compress -Depth 4))
            $request = [System.Net.HttpWebRequest]::Create($address)
            $request.Method = 'POST'
            $request.ContentType = 'application/json; charset=utf-8'
            $request.Headers['Authorization'] = 'Bearer ' + $connection.token
            $request.Proxy = $null
            $request.AllowAutoRedirect = $false
            $request.KeepAlive = $false
            $request.Timeout = 450
            $request.ReadWriteTimeout = 450
            $request.ContentLength = $bytes.Length
            $stream = $request.GetRequestStream()
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Dispose()
            $stream = $null
            $response = $request.GetResponse()
        } catch {
            # The desktop may be closed. Observing it must not affect the agent.
            break
        } finally {
            if ($stream) { $stream.Dispose() }
            if ($response) { $response.Dispose() }
            if ($request) { $request.Abort() }
        }
    }
} catch {
    # Never print hook decisions, model context, payloads, or connection secrets.
} finally {
    Write-AntigravityResponse
}
exit 0
