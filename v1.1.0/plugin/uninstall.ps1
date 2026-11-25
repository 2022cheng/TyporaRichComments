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
        try {
            if ($_.Path) {
                $candidates.Add((Join-Path (Split-Path $_.Path -Parent) "resources"))
            }
        } catch {
            # An inaccessible process path should not block the other candidates.
        }
    }
    Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*","HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*","HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "Typora*" } | ForEach-Object {
        if ($_.InstallLocation) {
            $candidates.Add((Join-Path $_.InstallLocation "resources"))
        }
        if ($_.DisplayIcon) {
            $candidates.Add((Join-Path (Split-Path ($_.DisplayIcon -replace ',\d+$','') -Parent) "resources"))
        }
    }
    @("D:\LenovoSoftstore\Typora\resources",(Join-Path $env:LOCALAPPDATA "Programs\Typora\resources"),(Join-Path $env:ProgramFiles "Typora\resources"),(Join-Path ${env:ProgramFiles(x86)} "Typora\resources")) | ForEach-Object { if ($_) { $candidates.Add($_) } }
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate "window.html") -PathType Leaf)) {
            return $candidate
        }
    }
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
    $dialog.Description = "Select the Typora resources folder"
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK -and (Test-Path -LiteralPath (Join-Path $dialog.SelectedPath "window.html"))) {
        return $dialog.SelectedPath
    }
    throw "Typora was not found. Use -TyporaResources to specify the resources folder."
}

# Resolve and validate the installation target.
$TyporaResources = Find-TyporaResources $TyporaResources
$window = Join-Path $TyporaResources "window.html"
$target = Join-Path $TyporaResources "typora-rich-comments"
if (-not (Test-Path -LiteralPath $window -PathType Leaf)) {
    throw "Typora window.html was not found: $window"
}
# Read explicitly as UTF-8 to preserve the Typora HTML file.
$html = Get-Content -LiteralPath $window -Raw -Encoding UTF8
$pattern = '(?s)\s*<!-- typora-rich-comments:start -->.*?<!-- typora-rich-comments:end -->\s*'
$clean = [regex]::Replace($html, $pattern, '')
# Persist only the changed loader section; document-side data is untouched.
Set-Content -LiteralPath $window -Value $clean -Encoding UTF8 -NoNewline
if (Test-Path -LiteralPath $target) {
    Remove-Item -LiteralPath $target -Recurse -Force
}
Write-Host "Rich Comments was uninstalled. Comment data was preserved." -ForegroundColor Green
Write-Host "Removed from: $TyporaResources"
Write-Host "Delete document-side .typora-comments folders manually only if desired."
