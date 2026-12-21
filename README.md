# FRIDAY for Windows

A Windows desktop assistant for application control, chat, screen questions and task planning. Commands work on this PC. For general questions, choose a ChatGPT account, an OpenAI or Claude API key, or a local Ollama model. Ollama is optional.

## Run it

1. Extract the entire archive. Keep the folder structure intact.
2. Double-click **Start-FRIDAY.cmd** inside the FRIDAY folder. The launcher uses Python 3.11 or newer and opens a private session on this computer in the default browser. If Python is missing, use the [official Windows installer](https://www.python.org/downloads/windows/).
3. Type **Open VS Code and Calculator and remind me in 25 minutes to take a break**. Check the names, paths and reminder time. Choose **Approve & run** or **Cancel**.
4. Keep the terminal open while you want reminders. You can close the browser tab. Press Enter in the terminal to reopen it. Press Ctrl+C in the terminal to stop the server.

Commands require no npm or pip packages, administrator rights, API key or account. ChatGPT sign-in uses Node.js 18 or newer. The launcher is an unsigned command script. Only use a copy you trust. Read it with a text editor if you want to inspect it.

## Connect an AI provider

To update an existing copy, stop its terminal with Ctrl+C, extract the new ZIP into a fresh folder and run the new launcher. Your saved routines, notes and reminders stay in the same local database.

### ChatGPT account

1. Open **Settings → ChatGPT → Continue with ChatGPT**. If FRIDAY reports that it cannot find Node.js, install [Node.js for Windows](https://nodejs.org/en/download) in its default Program Files folder.
2. Check that the browser takes you to OpenAI. Sign in there and review the permission to use your ChatGPT plan. Your plan and the service determine eligibility and usage limits. Signing in alone does not give permission to make AI requests.
3. Return to FRIDAY Settings. When connected, choose **Load models**, pick one and press **Use selected model**.
4. Try *Explain breadth-first search with a C++ example*. Review the sharing prompt. The model label shows which connection is active. Use **Manage usage** to review limits or **Settings → ChatGPT → Sign out** to disconnect. To use a second registration choose **Add another account** from the account menu.

This personal Windows app uses the [OpenAI sign-in flow](https://developers.openai.com/siwc/quickstart). The ChatGPT plan option requires an eligible account and permission to use it. It cannot read your existing ChatGPT history. If the plan option is unavailable, you can choose an API connection or local AI yourself. FRIDAY never switches to a paid API automatically.

### Claude or OpenAI API

1. Choose **Settings → Claude API** or **Settings → OpenAI API**.
2. Create a developer key in the [Claude Console](https://platform.claude.com/settings/keys) or [OpenAI platform](https://platform.openai.com/api-keys). Check API billing and limits first. API usage is billed separately from the chat subscriptions.
3. Enter the key only in the matching **API key** field inside FRIDAY. Select **Connect & load models**, pick a chat model and press **Use selected model**. The key needs model-list and inference permissions. Some listed models may have additional restrictions or lack image support.
4. **Disconnect** removes that key from the running server. After stopping and restarting the terminal, enter the key again to reconnect. Never paste passwords or keys in a chat, source file, screenshot or support message.

### Switching and sharing

- Select **Change** by the model label or **Settings** to switch. The mode menu returns to **Commands** for local desktop actions. Changing providers, accounts or models resets the context sent to the next model. **New chat** also clears the visible thread.
- For a cloud question, FRIDAY sends your text and up to six recent AI messages to the selected provider. The first prompt offers permission for ordinary messages in this chat. Uncheck it to confirm each message. Dictation submits text only when you send. Browser voice processing has separate privacy implications.
- Screen questions and **Plan with AI** require fresh confirmation for each cloud request. The screen review shows the text and whether an image is included. The cloud planner receives the task without your installed application list. FRIDAY checks the plan locally and asks before running it. Ordinary chat replies cannot run commands.
- Saved notes are excluded from cloud questions. Any text you deliberately include in your prompt is sent. The provider processes submissions under its own terms. Avoid private data and check any important answer. Online models in FRIDAY do not automatically browse the live web.
- **Manage usage** opens [ChatGPT usage settings](https://chatgpt.com/settings/usage). If a connection expires, choose **Reconnect ChatGPT**. If sign-out reports that revocation was not confirmed, disconnect the app in ChatGPT Settings.

## Desktop commands

| Try typing | What happens |
| --- | --- |
| Open VS Code and Notepad | Previews two app launches. |
| Show windows | Lists visible windows with titles. Pick the exact window and an action. |
| Switch to Chrome | Brings an existing Chrome window forward when Windows permits it. |
| Snap VS Code left | Moves a matching window into the left half of its monitor. |
| Maximize Notepad | Also try minimize, restore or close. Closing sends a normal close request. Check the app for a save prompt. |
| Open Notepad and write Revise graph traversal | Saves a new text file in Friday Projects and requests Notepad. No automated typing into an active window. |
| Open GitHub in Chrome | Opens a website in the named browser. Chrome, Edge, Brave and Firefox are supported when detected. |
| Search YouTube for shortest path algorithms | Opens the search in your browser. The website receives the query. |
| Next track | Sends the global media key. Other commands include Play pause, Previous track, Volume up, Volume down and Toggle mute. |
| Open Downloads | Opens the personal folder. |
| Find my DSA notes in Downloads | Shows matches. Select Open or Show in Explorer. |
| Create a React project named Atlas in VS Code | Creates a minimal project under your Windows home folder in Friday Projects, then requests VS Code. Also accepts a Python project or a folder. |
| Remind me to revise graphs at 8 PM | Sets a one-time reminder. Add tomorrow or use a delay such as in 15 minutes. |
| Remember that my favourite language is C++ | Saves a local note after approval. |
| What is my favourite language? | Looks up matching words in saved notes. |
| Calculate 18% of 1200 | Calculates a numeric expression without calling a language model. |
| Summarize followed by a paragraph | Selects important sentences using word overlap and graph ranking. |

During startup, FRIDAY finds common apps first and then checks matching Start menu entries. **Applications → Installed** lets you filter, refresh and pin four favourites. The four quick slots fill unused space with defaults. Some portable programs, admin tools and shortcuts with arguments are excluded. App detection and window recognition are separate. If several windows match, use **Applications → Windows**. Windows may restrict focusing, moving or closing some windows. A launch confirmation means the request was sent to Windows. It does not guarantee the program finished loading.

**Routines → New routine** lets you save a name such as *Study mode* and the command from step 3. Say or type *Run Study mode*. Routines require approval each time. Use up to eight steps. Complete file selection first when a file query has multiple matches. To control a newly opened window, wait for it to load and give the next command separately. FRIDAY resolves the targets before running a group of commands. If a step fails, FRIDAY stops and reports skipped steps. Earlier actions remain in effect.

React starters contain source files only. To run a generated React starter, open a terminal **inside the created folder** with a compatible Node.js installation and run `npm install` followed by `npm run dev`. This downloads dependencies. FRIDAY never installs packages or overwrites a project automatically.

## Voice and screen

- To upgrade, stop the previous FRIDAY terminal with Ctrl+C and extract the new ZIP to a fresh folder. Run the new launcher. Both versions use the same local database, including notes and reminders.
- Click the microphone or press **Ctrl+M** on the Assistant page. Start speaking when you see **Listening**. Words appear as the recognizer makes them available. Try saying *Open VS Code* or *Remind me in twenty five minutes to rest*.
- Let FRIDAY finish automatically or press **Enter** or **Stop** to keep the draft. **Esc** or **Cancel** restores the text you had before dictation. Switching to another tab also cancels active dictation. Review and edit before sending. A voice transcript never runs an action automatically.
- Windows mode prepares the recognizer once at startup with its microphone input disconnected. The same recognizer is reused between commands. The meter shows the Windows audio level while listening. If it stays flat, check the default recording device and microphone permission. If FRIDAY cuts you off, change **Settings → Voice → Pauses between words** from **Quick** to **Longer pauses**. Quick is the default for short commands.
- Windows needs an installed English desktop speech recognizer. **Check Windows speech** in Settings retries detection. The browser fallback requires your choice. Select **Use browser once** when offered, or **Settings → Voice → Browser** to make that choice persistent. Browser mode defaults to English (India), with US and UK options. Browser dictation may send audio to a speech service. If neither engine is available, try **Win + H** with the cursor in the message box. Windows voice typing may require internet access.
- Use the speaker button for spoken responses. A local English text-to-speech voice must be available in the browser.
- **Read screen** lets you select a screen or window, or choose a screenshot. FRIDAY captures one frame and ends sharing. Windows OCR extracts text locally. Choose **Key excerpts** for a short extractive summary. If capture is unavailable, choose an image file. Dismiss the dialog to discard the frame from the interface.
- With a model selected, check and edit the extracted text, then ask a question. Only enable **Include the frame** if you have a vision-capable model. Avoid capturing passwords and private information. OCR and model responses can contain errors.

## Optional local AI

If you prefer to run a model on this PC, choose Ollama. FRIDAY does not bundle model weights. The built-in commands, memory, reminders, file search, text extraction and sentence ranking work without a model.

1. Install [Ollama for Windows](https://ollama.com/download/windows) if you want this feature. Start Ollama.
2. In PowerShell, run `ollama pull qwen2.5:3b` for an example text model. Downloading a model uses several GB. A text model can answer questions about OCR text. To interpret the pixels directly, choose a compatible local vision model.
3. In **Settings → Ollama**, choose **Find models**, select the installed model and press **Use selected model**. The mode menu beside the microphone switches between Commands and Local AI.
4. In **Local AI**, try *Explain BFS with a small C++ example*. Chat replies are text. To request a desktop plan, type a task such as *Get my editor and calculator ready and remind me to pause in 25 minutes*, then choose **Plan with AI** from the mode menu before sending. This sends the task and detected app names to the local Ollama endpoint. FRIDAY checks the proposed commands and shows their exact targets before approval. If the model cannot plan a task, use Commands.

In Ollama mode, FRIDAY connects to 127.0.0.1 on port 11434. It filters out cloud-labelled models and remote entries. Use a trusted local installation and local weights. The optional notes switch adds up to 12 recent notes to local chat questions. Screen excerpts can appear in model replies. A model may give incorrect answers or propose the wrong app. Check each target before approving.

## Storage and limits

- ChatGPT registration details and session tokens are encrypted using Windows Data Protection under your Windows account in `%LOCALAPPDATA%\FridayAssistant\chatgpt.bin`. Sign-out removes the session tokens and retains the registration mapping so you can reconnect. API keys are held in server memory. Keep your Windows account and project folder private.

- FRIDAY listens only on IPv4 loopback and checks the session secret, host and request origin. Keep the private launcher URL to yourself. Do not expose the local server through a tunnel or host it publicly.
- Notes, reminders, routines, preferences and recent action labels are stored in `%LOCALAPPDATA%\FridayAssistant\friday.sqlite`. This database is not encrypted. Keep credentials out of notes, commands and routines. FRIDAY does not store microphone recordings, screenshots or full chat transcripts in this database. Apps and websites you open have their own privacy settings.
- Reminders are one-time desktop alerts. The PC must be awake and FRIDAY running to alert on time. Pending overdue reminders appear on restart. Mark them done in FRIDAY to clear them. Snooze postpones a reminder by ten minutes.
- File search scans available personal folders, returns up to 30 matches and stops after about 6 seconds or 50,000 files. Optional content matching reads at most 160,000 bytes per supported text or source file. Synced folders may cause your cloud client to fetch files. PDF matching uses filenames. Scripts and executables cannot be run from file search.
- The assistant only supports listed desktop operations. It cannot perform arbitrary clicks inside every application, install programs, run user-supplied shell code, send messages, handle payments or delete your computer's files. Web searches open result pages. FRIDAY does not read live results automatically.

## Development and tests

From the extracted FRIDAY directory in PowerShell, run the following commands individually.

```powershell
.\Start-FRIDAY.cmd --check
py -3 -m unittest discover -s tests -v
py -3 friday.py --preview
```

Preview prints a temporary loopback link. It uses an in-memory database, allows application discovery and blocks desktop execution, microphone, real file search, screenshot processing and model calls. Stop with Ctrl+C. The tests simulate Windows actions and model replies, exercise the HTTP permission checks and use temporary directories for file operations.

Voice tests use simulated events and never record a person. With Node.js installed, run `node --test tests/voice.test.js` for the browser controller tests. The optional `tests/sample.ps1` diagnostic synthesizes a phrase in memory and checks whether Windows can transcribe it without a microphone. It skips transcription if an English recognizer is missing.

- `voice.py` keeps the Windows speech worker ready, passes text and levels to the interface and cancels abandoned sessions.
- `ui/voice.js` handles partial transcripts, stopping, cancellation and browser speech recognition.

- `friday.py` implements the local HTTP interface, session validation and reminder scheduler.
- `assistant.py` implements command planning, approvals, file search, memory, sentence ranking and Ollama integration.
- `cloud.py` implements fixed HTTPS endpoints for OpenAI Responses and Anthropic Messages. `accounts.py` handles sign-in and Windows credential protection. `verify_identity.cjs` uses Node's cryptography library for ID token verification.
- `ui/providers.js` handles connections, model selection, usage links and sharing prompts. Run `node --test tests/identity.test.js tests/provider-ui.test.js tests/voice.test.js` for the JavaScript tests. Provider tests use simulated responses and temporary test credentials. They never contact an AI provider or use account credits.
- `native.py` implements app discovery, launch and Win32 window controls.
- `windows/` contains the fixed PowerShell adapters for app discovery, dictation and Windows OCR.
- `ui/` contains the browser interface and local assets. See Third-party-notices.txt for font and icon licences.
