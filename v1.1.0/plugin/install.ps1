[CmdletBinding()]
param([string]$TyporaResources = "")
$ErrorActionPreference = "Stop"

# Resolve the target from explicit path, process, registry, or folder picker.
function Find-TyporaResources {
    param([string]$ExplicitPath)
    $candidates = [System.Collections.Generic.List[string]]::new()
    if ($ExplicitPath) {
        $candidates.Add($ExplicitPath)
    }
    Get-Process Typora -ErrorAction SilentlyContinue | ForEach-Object {
        try { if ($_.Path) { $candidates.Add((Join-Path (Split-Path $_.Path -Parent) "resources")) } } catch {}
    }
    $registryRoots = @(
        "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
    )
    Get-ItemProperty $registryRoots -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "Typora*" } | ForEach-Object {
        if ($_.InstallLocation) {
            $candidates.Add((Join-Path $_.InstallLocation "resources"))
        }
        if ($_.DisplayIcon) {
            $candidates.Add((Join-Path (Split-Path ($_.DisplayIcon -replace ',\d+$','') -Parent) "resources"))
        }
    }
    @(
        "D:\LenovoSoftstore\Typora\resources",
        (Join-Path $env:LOCALAPPDATA "Programs\Typora\resources"),
        (Join-Path $env:ProgramFiles "Typora\resources"),
        (Join-Path ${env:ProgramFiles(x86)} "Typora\resources")
    ) | ForEach-Object { if ($_) { $candidates.Add($_) } }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate "window.html") -PathType Leaf)) {
            return $candidate
        }
    }
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
    $dialog.Description = "Select the Typora resources folder that contains window.html"
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        if (Test-Path -LiteralPath (Join-Path $dialog.SelectedPath "window.html") -PathType Leaf) {
            return $dialog.SelectedPath
        }
        throw "The selected folder does not contain window.html: $($dialog.SelectedPath)"
    }
    throw "Typora was not found. Run again with -TyporaResources and specify the resources folder."
}

# Resolve and validate the installation target.
$TyporaResources = Find-TyporaResources $TyporaResources
$window = Join-Path $TyporaResources "window.html"
if (-not (Test-Path -LiteralPath $window -PathType Leaf)) {
    throw "Typora window.html was not found: $window"
}
$target = Join-Path $TyporaResources "typora-rich-comments"
$backup = "$window.typora-rich-comments.bak"
$start = '<!-- typora-rich-comments:start -->'
$end = '<!-- typora-rich-comments:end -->'
$block = @"
$start
<link rel="stylesheet" href="./typora-rich-comments/standalone.css">
<script src="./typora-rich-comments/standalone.js" defer></script>
$end
"@
# Read explicitly as UTF-8 to preserve the Typora HTML file.
$html = Get-Content -LiteralPath $window -Raw -Encoding UTF8
# Keep the first pre-install backup for manual recovery.
if (-not (Test-Path -LiteralPath $backup)) {
    Copy-Item -LiteralPath $window -Destination $backup
}
$pattern = '(?s)\s*<!-- typora-rich-comments:start -->.*?<!-- typora-rich-comments:end -->\s*'
$html = [regex]::Replace($html, $pattern, '')
if ($html -notmatch '</body>') {
    throw "window.html does not contain </body>. Installation stopped."
}
$html = $html -replace '</body>', "$block`r`n</body>"
# Deploy only the comment plugin assets.
New-Item -ItemType Directory -Path $target -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "standalone.js") -Destination $target -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "standalone.css") -Destination $target -Force
# Persist only the changed loader section; document-side data is untouched.
Set-Content -LiteralPath $window -Value $html -Encoding UTF8 -NoNewline
Write-Host "Rich Comments installed successfully. Restart Typora." -ForegroundColor Green
Write-Host "Installed to: $TyporaResources"
Write-Host "Hotkey: Ctrl + Alt + M"
