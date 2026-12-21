# Optional diagnostic. Synthesize a phrase in memory and test local dictation.
# Never binds an input device, plays a sound or submits a desktop command.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Speech
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$helper = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
} | Select-Object -First 1
$synth = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
$stream = [System.IO.MemoryStream]::new()
try {
    $task = $helper.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null,@($synth.SynthesizeTextToStreamAsync('Open calculator.')))
    $speech = $task.GetAwaiter().GetResult()
    $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($speech)
    $reader.CopyTo($stream)
    $reader.Dispose()
    $stream.Position = 0
    if ($stream.Length -lt 1000) { throw 'Sample could not be generated.' }
    Write-Output ("Generated Open calculator in memory, {0} bytes." -f $stream.Length)
    $info = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object {$_.Culture.TwoLetterISOLanguageName -eq 'en'} | Select-Object -First 1
    if (-not $info) {
        Write-Output 'Skipped recognition. No English speech engine available in this session.'
    } else {
        $r = [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
        try {
            $r.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
            $r.SetInputToWaveStream($stream)
            $result = $r.Recognize()
            if ($result) { Write-Output ('Transcription: ' + $result.Text) }
            else { Write-Output 'No words recognized.' }
        } finally { $r.Dispose() }
    }
} finally {
    $synth.Dispose()
    $stream.Dispose()
}
