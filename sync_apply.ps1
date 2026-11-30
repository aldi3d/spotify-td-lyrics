$target = Join-Path $PSScriptRoot "extensions\td_lyrics.js"
$dest = Join-Path $env:APPDATA "spicetify\Extensions\td_lyrics.js"

Copy-Item -Path $target -Destination $dest -Force
spicetify config extensions td_lyrics.js
spicetify apply
Write-Host "Synced & applied td_lyrics.js to Spicetify!" -ForegroundColor Green
