# XR table study

This standalone viewer has no game state, networking or saved placements. With the repository dependencies installed, open /xr.html on the local Vite server. For a headset, run the narrower server from the checkout.

```sh
node --import tsx tools/xr-viewer.ts --art
```

Open http://127.0.0.1:19322/xr.html. The server builds once in memory. Omit --art for the procedural public study. It serves the four public turnaround sheets. With --art it also serves camp.json, crypt.json and standees.zip under the normal LIBREGLOOM_CACHE/gh2e-art directory. No private assets are built into the viewer. For a standalone headset, forward the same loopback port over SSH with `ssh -N -R 127.0.0.1:19322:127.0.0.1:19322 HEADSET`. Use the existing WebXR-enabled browser. A sleeping headset can leave an apparently successful session at one frame.

The crypt pairs Bruiser and Spellweaver models with Cultist and Night standees. Camp pairs Cragheart and Silent Knife with Earth and Frost. Missing models fall back to directional standees and missing sheets to pawns. Both eyes share a standee heading.

## Controls

- Desktop drag orbits, scroll zooms and click selects. In XR, use the trigger and controller ray. The gold radio buttons show the selected wall mode and scene. Pick any option directly. Reveal or Hide toggles the whole map.
- Cut removes the union of both eyes' blocking wall tops. Ghost fades those same parts. Focus restricts the test to the selected floor point. Full and Low are comparison extremes. The cut stays for 200 ms after both views clear. All changes are visual.
- Select up to two sample cards. Select a filled slot to clear it. Fan moves cards to the opposite grip and back.
- Hold one grip to move the board or two to turn and scale it. The tray keeps its size. Place takes the next trigger's grip position as table center. Reset brings it back in front of the viewer. Exit ends XR.
- Passthrough requests immersive AR. Enter VR uses an opaque background. Anchors are optional and used after Place if available. Without them placement lasts in the current reference space. Hit testing is probed only. No physical surface detection, real-world depth occlusion or persistent anchors.

## Checks

Run `node --import tsx --test tests/engine/xr-wall.test.ts` and `npm run verify -- tests/xr-viewer.spec.ts`. In the browser, window.xrStudy reports frame and view counts, blend mode, grants and tracking state. The optional ?captureEyes query samples both app viewports at frame 101 into window.captures. Readback can stall rendering. It excludes the compositor's real-world image.

The Frame test needed native framebuffer scale with antialiasing off. With scaled multisampling, a running animation loop concealed GL_INVALID_FRAMEBUFFER_OPERATION and black captures. Check both eyes for scene content and errors, and check that the surroundings actually show through in the headset.
