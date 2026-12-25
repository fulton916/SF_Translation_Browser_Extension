# Launch video source

Builds `media/sf-translation-locator-launch.mp4` (22 s, 1920×1080, 30 fps). The panel is drawn by the real `src/content.js`;
the lookup results come from `src/locator.js` and `src/pageCheck.js`. The Salesforce page and its data are a mock-up, and the save is simulated.

Needs Node 22, Playwright with Chromium, Python with numpy, and ffmpeg. Run in this folder:

```
node gen.mjs            # data.js: lookup results
python3 audio.py        # audio.wav
node render.mjs full    # frames/ (node render.mjs 2.5 10 draws stills at those seconds)
cp frames/0075.png frames/0000.png   # thumbnail
ffmpeg -y -framerate 30 -i frames/%04d.png -i audio.wav -c:v libx264 -preset slow -crf 16 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest -movflags +faststart ../sf-translation-locator-launch.mp4
```
