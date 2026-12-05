$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edge)) { $edge = "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe" }

$url = 'file:///' + ($dir -replace '\\', '/') + '/storyboard-canvas.html'
$name = [string][char]0x5206 + [char]0x955C + [char]0x62FC + [char]0x677F + '.lnk'

$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\' + $name)
$lnk.TargetPath = $edge
$lnk.Arguments = '--app="' + $url + '" --window-size=1440,900'
$lnk.WorkingDirectory = $dir
$lnk.IconLocation = "$dir\storyboard-canvas.ico,0"
$lnk.Description = 'Storyboard Canvas'
$lnk.Save()

Write-Host 'Done. Desktop shortcut created.'
