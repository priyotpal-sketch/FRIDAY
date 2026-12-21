# Start the recognizer once. Only a "listen" request may open the default input.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$source = @'
using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Speech.Recognition;
using System.Threading;

public sealed class FridaySpeech {
    readonly BlockingCollection<string> messages = new BlockingCollection<string>();
    readonly Stopwatch levels = Stopwatch.StartNew();
    readonly SpeechRecognitionEngine engine;
    volatile string session = "";
    volatile string lastText = "";
    volatile string outcome = "";
    bool cancel;

    static void Emit(string id, string kind, string data) {
        Console.WriteLine(id + "\t" + kind + "\t" + data.Replace('\n',' ').Replace('\t',' ').Replace('\r',' '));
        Console.Out.Flush();
    }

    public FridaySpeech(RecognizerInfo info) {
        engine = new SpeechRecognitionEngine(info);
        engine.SetInputToNull();
        engine.InitialSilenceTimeout = TimeSpan.FromSeconds(6);
        engine.BabbleTimeout = TimeSpan.FromSeconds(4);
        engine.LoadGrammar(new DictationGrammar());
        // These choices compete with ordinary dictation. They never invoke actions.
        try {
            GrammarBuilder commands = new GrammarBuilder();
            commands.Culture = info.Culture;
            commands.Append(new Choices("open", "launch", "close", "focus", "maximize", "minimize", "restore"));
            commands.Append(new Choices("VS Code", "Visual Studio Code", "Calculator", "Notepad", "Google Chrome",
                "Chrome", "Microsoft Edge", "YouTube", "GitHub", "Chat GPT", "WhatsApp", "File Explorer",
                "Downloads", "Documents", "Spotify", "Paint", "Gmail", "LeetCode", "Settings", "PowerPoint",
                "Excel", "Word", "Brave", "Firefox", "Claude", "Discord"));
            engine.LoadGrammar(new Grammar(commands));
        } catch (Exception) { /* A missing pronunciation must not disable dictation. */ }

        engine.SpeechHypothesized += delegate(object sender, SpeechHypothesizedEventArgs e) {
            if (e.Result != null && e.Result.Text.Length > 0) Emit(session, "partial", e.Result.Text);
        };
        engine.AudioLevelUpdated += delegate(object sender, AudioLevelUpdatedEventArgs e) {
            if (levels.ElapsedMilliseconds >= 95) {
                levels.Restart();
                Emit(session, "level", e.AudioLevel.ToString(CultureInfo.InvariantCulture));
            }
        };
        engine.RecognizeCompleted += delegate(object sender, RecognizeCompletedEventArgs e) {
            string id = session;
            lastText = "";
            outcome = "empty";
            if (e.Error != null) outcome = "error";
            else if (!e.Cancelled && e.Result != null && !String.IsNullOrWhiteSpace(e.Result.Text)) {
                lastText = e.Result.Text;
                outcome = e.Result.Confidence < 0.50f ? "uncertain" : "final";
            }
            messages.Add("complete " + id);
        };
    }

    void Release(string result, string value) {
        string id = session;
        session = "";
        try { engine.SetInputToNull(); }
        catch (Exception) {
            Emit(id, "error", "");
            throw;
        }
        Emit(id, result, value);
        lastText = "";
    }

    void Run() {
        Thread input = new Thread(new ThreadStart(delegate {
            try {
                string line;
                while ((line = Console.ReadLine()) != null) messages.Add(line);
            } finally { messages.Add("quit"); }
        }));
        input.IsBackground = true;
        input.Start();
        Emit("-", "ready", engine.RecognizerInfo.Culture.Name);
        try {
            foreach (string line in messages.GetConsumingEnumerable()) {
                if (line == "quit") break;
                string[] p = line.Split(' ');
                if (p.Length < 2) continue;
                if (p[0] == "listen" && session == "") {
                    session = p[1];
                    cancel = false;
                    try {
                        bool relaxed = p.Length > 2 && p[2] == "relaxed";
                        engine.EndSilenceTimeout = TimeSpan.FromMilliseconds(relaxed ? 320 : 140);
                        engine.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(relaxed ? 950 : 360);
                        engine.SetInputToDefaultAudioDevice();
                        engine.RecognizeAsync(RecognizeMode.Single);
                        Emit(session, "listening", "");
                    } catch (Exception) { Release("error", ""); }
                } else if (session == p[1] && session != "") {
                    if (p[0] == "complete") {
                        Release(cancel ? "cancelled" : outcome, cancel ? "" : lastText);
                    } else if (p[0] == "cancel" || p[0] == "finish") {
                        cancel = p[0] == "cancel";
                        try {
                            if (cancel) engine.RecognizeAsyncCancel();
                            else engine.RecognizeAsyncStop();
                        } catch (InvalidOperationException) { /* completion already queued */ }
                    }
                }
            }
        } finally {
            if (session != "") { try { engine.RecognizeAsyncCancel(); } catch {} }
            engine.Dispose();
        }
    }

    public static void Start() {
        RecognizerInfo chosen = null;
        foreach (RecognizerInfo item in SpeechRecognitionEngine.InstalledRecognizers()) {
            if (item.Culture.TwoLetterISOLanguageName != "en") continue;
            if (chosen == null) chosen = item;
            if (item.Culture.Name == "en-IN") { chosen = item; break; }
        }
        if (chosen == null) { Emit("-", "missing", ""); return; }
        new FridaySpeech(chosen).Run();
    }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies ([System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location)
[FridaySpeech]::Start()
