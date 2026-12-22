# Setup on Windows

Everything here is free. Do step 1 first; you can make videos before doing the rest.

## 1. Install (PowerShell)

Paste this one line. It installs everything into `aimos-app` in your user folder, and is safe to run again:

    irm https://raw.githubusercontent.com/Aran508/n8n/claude/lucid-mendel-46cbp9/aimos/setup.ps1 | iex

Afterwards, double-click `start.cmd` in `aimos-app\aimos` to start AIMOS. The commands below are typed in that folder.

`doctor` lists anything still missing.

**Who writes the scripts.** The default is your own Claude Code: open it in this folder and type `/write-script`. It uses
your existing plan and no API credit. For fully automatic writing with no Claude at all, run
`winget install Ollama.Ollama`, then `ollama pull qwen3:8b` (5 GB) and set `writer: ollama` in `config.yaml`. In testing
it took 5 to 13 minutes per attempt without a graphics card, and its drawings were often too simple or repeated; the engine
refuses those and asks again.

Try it: `uv run aimos preview samples/train-wheels.json`, then `uv run aimos run` to start the engine and dashboard.

## 2. Telegram approval

1. In Telegram, open **@BotFather**, send `/newbot`, follow the questions.
2. Put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
3. Send your new bot any message and run `uv run aimos telegram-id`. Put the number in `.env`.

## 3. YouTube research key

At console.cloud.google.com: create a project, enable **YouTube Data API v3** and **YouTube Analytics API**, create an API
key limited to the YouTube Data API, and put it in `.env` as `YOUTUBE_API_KEY`. No billing account is needed.
Then: `uv run aimos niches`

## 4. Connect YouTube

1. In the same Google project, open **Google Auth Platform** and press **Get started**. App name: AIMOS. Audience: **External**.
2. Open **Audience**, then under **Test users** add the Google account that owns your channel.
3. Open **Clients**, **Create client**, type **Desktop app**. Keep the window with the client ID and secret open.
4. Run `uv run aimos connect youtube`, paste both, and sign in on Google's page. Tick every permission box.
   Google warns that the app is not verified. That is expected: it is your own app.

While the app is in "Testing", Google ends the sign-in after about 7 days; run the same command again.
Uploads from a project that has not passed Google's audit stay private. Apply for the audit, and until it passes leave
`youtube.audit_passed: false`: the engine saves each day's videos in `export/` with the title, text and time for you.

## 5. Connect Instagram

Your Instagram must be a professional account (Creator or Business). A Facebook Page is not needed.

1. At developers.facebook.com/apps press **Create app**, choose **Manage messaging & content on Instagram**, and connect it to
   a business portfolio (Meta offers to create a free one).
2. Open **Use cases**, **Customize**, **API setup with Unified login**. Under **Configure your app** press **Create new
   configuration**, then **Edit permissions**: keep `instagram_content_publish`, add `instagram_manage_insights`, remove the ads
   permissions. Choose a token that does not expire if Meta offers it. Press **Use this configuration**.
3. Under **Generate access tokens** press **Add account** and invite your Instagram account. Accept on instagram.com:
   **Settings**, **Website permissions**, **Apps and websites**, **Tester invites**.
4. Press **Generate token** and copy it. Meta shows it once.
5. Run `uv run aimos connect instagram` and paste it.
6. In the Instagram app, turn on the AI-generated label for your profile, then run `uv run aimos label-on`.

Reels are posted at their exact time by this program, so the PC must be on and awake then. A missed Reel moves to the next slot.
YouTube videos are uploaded early and YouTube publishes them itself, so the PC may be off.

## 6. Products and the bio link

Copy `products.example.yaml` to `products.yaml`, fill it in, run `uv run aimos products`, then
`uv run aimos add-topic "How a caliper measures" --product "Digital caliper 150 mm"`.
`uv run aimos bio` builds a page you can host free on GitHub Pages, Cloudflare Pages or Netlify.

## Going live

Set `dry_run: false` in `config.yaml` when you are ready. Your approval is still needed for every video.
Run `uv run aimos backup` weekly.
