param(
    [string]$Application = (Join-Path $PSScriptRoot '../src-tauri/target/release/linknest.exe'),
    [string]$Cli = (Join-Path $PSScriptRoot '../cli/target/release/linknest-cli.exe')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$expectedVersion = (Get-Content (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version
$Application = (Resolve-Path $Application).Path
$Cli = (Resolve-Path $Cli).Path
$sandbox = Join-Path $env:LOCALAPPDATA ('Temp/opencode/ln-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$dataDirectory = Join-Path $sandbox 'data'
$socket = Join-Path $sandbox 'ipc/s.sock'
New-Item -ItemType Directory -Path $dataDirectory -Force | Out-Null
$fixture = @{
    schemaVersion = 1; categories = @(); groups = @(); websites = @()
    settings = @{
        theme = 'light'; view = 'grid'; density = 'comfortable'; confirmBeforeDelete = $true
        autoStart = $false; silentStart = $true; closeToTray = $false; toggleShortcut = 'Alt+Shift+B'
    }
}
$fixture | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dataDirectory 'navigation.json') -Encoding utf8

function Invoke-LinkNest([string[]]$Arguments, [int]$ExpectedExit = 0) {
    $errorFile = Join-Path $sandbox 'cli.stderr'
    $output = & $Cli --socket $socket @Arguments 2> $errorFile
    $code = $LASTEXITCODE
    if ($code -ne $ExpectedExit) {
        throw "CLI exit $code, expected ${ExpectedExit}: $Arguments; $(Get-Content $errorFile -Raw)"
    }
    $text = if ($ExpectedExit -eq 0) { $output -join "`n" } else { Get-Content $errorFile -Raw }
    return ($text | ConvertFrom-Json)
}
function Assert-True($Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

$watcher = [System.IO.FileSystemWatcher]::new($sandbox, 's.sock')
$watcher.IncludeSubdirectories = $true
$eventName = 'LinkNestSmoke-' + [guid]::NewGuid().ToString('N')
$null = Register-ObjectEvent -InputObject $watcher -EventName Created -SourceIdentifier $eventName
$oldData = $env:LINKNEST_DATA_DIR
$oldSocket = $env:LINKNEST_SOCKET
$oldManager = $env:LINKNEST_SYNC_MANAGER_DIR
$appProcess = $null
try {
    $env:LINKNEST_DATA_DIR = $dataDirectory
    $env:LINKNEST_SOCKET = $socket
    $env:LINKNEST_SYNC_MANAGER_DIR = Join-Path $sandbox 'manager'
    $appProcess = Start-Process -FilePath $Application -PassThru -WorkingDirectory (Split-Path $Application) -RedirectStandardError (Join-Path $sandbox 'app.stderr')
    $env:LINKNEST_DATA_DIR = $oldData
    $env:LINKNEST_SOCKET = $oldSocket
    $env:LINKNEST_SYNC_MANAGER_DIR = $oldManager
    if (-not (Test-Path $socket)) {
        $null = Wait-Event -SourceIdentifier $eventName -Timeout 45
    }
    Assert-True (Test-Path $socket) "Application did not open its isolated socket; see $sandbox"

    $status = (Invoke-LinkNest @('status')).result
    Assert-True ($status.version -eq $expectedVersion) 'Unexpected application version'
    $initialRevision = $status.revision
    $category = (Invoke-LinkNest @('categories', 'add', '{"name":"CLI smoke"}')).result.item
    $groupJson = @{ name = 'Fixture group'; categoryId = $category.id } | ConvertTo-Json -Compress
    $group = (Invoke-LinkNest @('groups', 'add', $groupJson)).result.item
    $siteJson = @{ title = 'Fixture example'; url = 'example.com'; groupId = $group.id; tags = @('smoke') } | ConvertTo-Json -Compress
    $site = (Invoke-LinkNest @('websites', 'add', $siteJson)).result.item
    $search = (Invoke-LinkNest @('websites', 'search', 'smoke')).result
    Assert-True ($search.total -eq 1) 'Search did not find the fixture website'
    $revision = (Invoke-LinkNest @('status')).result.revision
    $null = Invoke-LinkNest @('websites', 'update', $site.id, '{"favorite":true}', '--expected-revision', $revision)
    $stale = Invoke-LinkNest @('websites', 'update', $site.id, '{"favorite":false}', '--expected-revision', $initialRevision) 1
    Assert-True ($stale.error.code -eq 'revision_conflict') 'Stale revision was accepted'

    $backup = Join-Path $sandbox 'export.json'
    $null = Invoke-LinkNest @('data', 'export', $backup)
    Assert-True ((Get-Content $backup -Raw | ConvertFrom-Json).websites[0].favorite) 'Export lost the update'
    $revision = (Invoke-LinkNest @('status')).result.revision
    $null = Invoke-LinkNest @('data', 'import', $backup, '--expected-revision', $revision)
    $revision = (Invoke-LinkNest @('status')).result.revision
    $guard = Invoke-LinkNest @('categories', 'delete', $category.id, '--expected-revision', $revision) 1
    Assert-True ($guard.error.code -eq 'cascade_required') 'Nonempty parent deletion was accepted without cascade'
    $null = Invoke-LinkNest @('categories', 'delete', $category.id, '--cascade', '--expected-revision', $revision)
    $document = (Invoke-LinkNest @('data', 'get')).result.data
    Assert-True ($document.categories.Count -eq 0 -and $document.groups.Count -eq 0 -and $document.websites.Count -eq 0) 'Cascade left orphan data'
    $null = Invoke-LinkNest @('settings', 'update', '{"theme":"dark","density":"compact"}')
    $settings = (Invoke-LinkNest @('settings', 'get')).result
    Assert-True ($settings.settings.theme -eq 'dark' -and $settings.settings.density -eq 'compact') 'Preferences were not saved'
    $sync = (Invoke-LinkNest @('sync', 'status')).result
    Assert-True ($sync.manager_running -is [bool]) 'Sync status lacks an online probe result'
    [pscustomobject]@{
        Passed = $true; Version = $status.version; FixtureDirectory = $sandbox
        ManagerRunning = $sync.manager_running
        Checks = 'query, CRUD, search, CAS conflict, export/import, cascade guard, cascade delete, preferences, sync status'
    } | ConvertTo-Json
} finally {
    $env:LINKNEST_DATA_DIR = $oldData
    $env:LINKNEST_SOCKET = $oldSocket
    $env:LINKNEST_SYNC_MANAGER_DIR = $oldManager
    if ($appProcess -and -not $appProcess.HasExited) {
        Stop-Process -Id $appProcess.Id -ErrorAction SilentlyContinue
    }
    Unregister-Event -SourceIdentifier $eventName
    Get-Event -SourceIdentifier $eventName -ErrorAction SilentlyContinue | Remove-Event
    $watcher.Dispose()
}
