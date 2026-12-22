# Starts Jasmine on Windows. It uses Node.js 24 if you have it. If not, it downloads a copy from nodejs.org into this
# folder and checks it. Nothing is installed on the rest of the computer.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Set-Location (Split-Path $PSScriptRoot -Parent)

function Test-Node($path) {
  if (-not $path -or -not (Test-Path $path)) { return $false }
  return [int]((& $path -p 'process.versions.node.split(String.fromCharCode(46))[0]') -as [int]) -ge 24
}

$found = Get-Command node.exe -ErrorAction SilentlyContinue
$node = if ($found) { $found.Source } else { $null }
if (-not (Test-Node $node)) {
  $node = Join-Path $PWD '.runtime\node\node.exe'
  if (-not (Test-Node $node)) {
    $cpu = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $base = 'https://nodejs.org/dist/latest-v24.x'
    Write-Host 'Getting Node.js, which runs Jasmine. This happens once.'
    Remove-Item .runtime\download, .runtime\node -Recurse -Force -ErrorAction SilentlyContinue
    New-Item .runtime\download -ItemType Directory -Force | Out-Null
    Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile .runtime\download\sums -UseBasicParsing
    $line = Get-Content .runtime\download\sums | Where-Object { $_ -match "  node-v[0-9.]+-win-$cpu\.zip$" } | Select-Object -First 1
    $want, $file = $line -split '\s+'
    $zip = ".runtime\download\$file"
    Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $want) { Remove-Item .runtime\download -Recurse -Force; throw 'The download was damaged. Start again.' }
    Expand-Archive $zip -DestinationPath .runtime\download -Force
    Move-Item (Join-Path .runtime\download ([IO.Path]::GetFileNameWithoutExtension($file))) .runtime\node
    Remove-Item .runtime\download -Recurse -Force
  }
}
& $node scripts\launch.mjs @args
exit $LASTEXITCODE
