# harbor-vm-image

The image for Harbor's **Virtual Machine** app: [qemus/qemu](https://github.com/qemus/qemu) with a better viewer.

- **Clipboard:** copy and paste between the browser and the machine with the normal shortcuts. On a Mac, Cmd+C / X / V
  work; add Shift in a terminal. Text only, 1 MB at most. Works over plain http; over https Chrome can also share the
  clipboard as soon as you return to the window, so the paste entries in the machine's own menus work.
- **Screen:** the machine's screen takes the size of the browser window.
- **Screen detail:** in a big window the machine draws fewer pixels and the picture is stretched to fit, which is faster.
  *Automatic* stays under 2.75 million pixels (a 3822 x 1472 window gets 70% of its width and height) and leaves smaller
  windows alone. Change it in the viewer: gear, *Screen detail*. It works with *Scaling mode: Remote resizing*.

Only the viewer changes. QEMU and `/storage` are upstream's, so an existing machine keeps its disk when it moves to
this image.

## Needed in the app's compose.yaml

The clipboard channel must have `mouse=off` (`-chardev qemu-vdagent,id=vdagent0,name=vdagent,mouse=off,clipboard=on`).
It carries the mouse too by default, and that path keeps the old screen size: after a resize the pointer is off.

`LOSSY: "Y"` is recommended: without it QEMU ignores the viewer's *Quality* setting.

If the screen does not follow the window, the browser has an older choice saved: gear, *Scaling mode: Remote resizing*.

## Inside the machine

- Clipboard: `spice-vdagent` (Kali has it).
- Screen size, Kali: run [guest/kali-fit-screen.sh](guest/kali-fit-screen.sh) once, in a terminal on the desktop, as your
  user. Until then the picture is scaled to fit the window.

## Files

- `viewer/harbor-viewer.js`: the additions; wraps noVNC's `UI`, edits no noVNC file.
- `Dockerfile`: adds that file, one line in `vnc.html`, and `"resize": "remote"` in `defaults.json`. The build fails when
  upstream's viewer no longer has what the additions use.
