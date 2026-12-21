$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$items = @()
try {
    $items += @(Get-StartApps | Where-Object { $_.AppID -match '^[\w.-]+_[\w]+![\w.-]+$' } | ForEach-Object {
        @{name=$_.Name; target=$_.AppID; kind='store'}
    })
} catch {}
try {
    $shell = New-Object -ComObject WScript.Shell
    foreach ($root in @([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))) {
        if (-not $root) { continue }
        $shortcuts = Get-ChildItem -LiteralPath $root -Filter '*.lnk' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 450
        foreach ($file in $shortcuts) {
            try {
                $shortcut = $shell.CreateShortcut($file.FullName)
                if ($shortcut.TargetPath -match '^[A-Za-z]:\\.*\.exe$' -and -not $shortcut.Arguments) {
                    $items += @{name=$file.BaseName; target=$shortcut.TargetPath; kind='exe'}
                }
            } catch {}
        }
    }
} catch {}
ConvertTo-Json -InputObject @($items) -Compress
