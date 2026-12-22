# AIMOS setup for Windows. Safe to run again: it skips what is already done and never touches your .env values.
# Installs only free programs, using winget (built into Windows 10 and 11).

function Install-Aimos {
    $ErrorActionPreference = 'Stop'
    $branch = 'claude/lucid-mendel-46cbp9'
    $base = Join-Path $HOME 'aimos-app'
    $app = Join-Path $base 'aimos'

    function Step($text) { Write-Host "`n== $text" -ForegroundColor Yellow }
    function Need($what) { if ($LASTEXITCODE -ne 0) { throw "$what did not finish (code $LASTEXITCODE)." } }
    function Update-Path {
        $saved = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) | Where-Object { $_ }
        $env:Path = (@($env:Path) + $saved) -join [IO.Path]::PathSeparator
    }
    function Get-Program($command, $id, $name) {
        if (Get-Command $command -ErrorAction SilentlyContinue) { Write-Host "$name is already installed."; return }
        Write-Host "Installing $name ..."
        winget install --id $id --exact --source winget --accept-package-agreements --accept-source-agreements
        Update-Path
        if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
            throw "$name was not found after installing. Close PowerShell, open it again and paste the same command."
        }
    }

    Step '1 of 5: programs'
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw 'winget is missing. Install "App Installer" from the Microsoft Store, then paste the same command again.'
    }
    Get-Program 'git' 'Git.Git' 'Git'
    Get-Program 'uv' 'astral-sh.uv' 'uv (Python)'
    Get-Program 'node' 'OpenJS.NodeJS.LTS' 'Node.js'
    Get-Program 'ffmpeg' 'Gyan.FFmpeg' 'FFmpeg'
    if (-not (Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll")) {
        Write-Host 'Installing the Microsoft C++ runtime (the voice needs it) ...'
        winget install --id Microsoft.VCRedist.2015+.x64 --exact --source winget --accept-package-agreements --accept-source-agreements
    }

    Step '2 of 5: AIMOS'
    if (Test-Path (Join-Path $base '.git')) {
        git -C $base pull --ff-only
        if ($LASTEXITCODE -ne 0) { Write-Host 'Kept your current version: the update clashes with files you changed.' -ForegroundColor Red }
    } else {
        git clone --depth 1 --filter=blob:none --sparse --branch $branch https://github.com/Aran508/n8n.git $base
        Need 'The download'
        git -C $base sparse-checkout set aimos
        Need 'The download'
    }
    Set-Location $app

    Step '3 of 5: engine and animation parts (a few minutes)'
    uv sync --extra voice
    Need 'The Python setup'
    # npm.cmd, because Windows often blocks the npm.ps1 script
    $npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { 'npm.cmd' } else { 'npm' }
    Push-Location video
    try { & $npm install --no-audit --no-fund; Need 'The animation setup' } finally { Pop-Location }

    Step '4 of 5: settings and voice (350 MB, once)'
    uv run aimos init
    Need 'Creating your settings'
    uv run aimos setup-voice
    Need 'The voice download'

    Step '5 of 5: check'
    uv run aimos doctor

    Write-Host "`nInstalled in: $app" -ForegroundColor Green
    Write-Host 'Telegram, YouTube and Instagram may still show [--]. That is normal; they come next.'
    Write-Host 'Start AIMOS any time by double-clicking start.cmd in that folder, or type now:  .\start.cmd'
}

try { Install-Aimos } catch { Write-Host "`nSTOPPED: $_" -ForegroundColor Red; Write-Host 'Copy the last 20 lines and send them to Claude.' }
