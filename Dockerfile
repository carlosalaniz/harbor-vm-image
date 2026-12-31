# The VM image of Harbor's "Virtual Machine" app: qemus/qemu with a viewer that shares the clipboard and follows the
# browser window. Only the viewer changes; QEMU, its scripts and /storage are upstream's.
FROM qemux/qemu:7.50@sha256:e7f6fda52503a546fd649670ba46e4bc23dc6dcef275bc3fac48877fbbc430df

COPY viewer/harbor-viewer.js /usr/share/novnc/app/harbor-viewer.js

# Each step fails the build when upstream's files no longer look as expected
RUN set -eu; cd /usr/share/novnc; \
    chmod 644 app/harbor-viewer.js; \
    sed -i '0,/<script type="module">/s//<script type="module" src="app\/harbor-viewer.js"><\/script>\n\n    <script type="module">/' vnc.html; \
    grep -q 'app/harbor-viewer.js' vnc.html; \
    sed -i 's/"resize": "scale"/"resize": "remote"/' defaults.json; \
    grep -q '"resize": "remote"' defaults.json; \
    for name in clipboardReceive applyResizeMode connectFinished showStatus; do grep -q "    $name(" app/ui.js; done; \
    grep -q '    clipboardPasteFrom(' core/rfb.js; \
    grep -q '    extendedClipboardProvide(' core/rfb.js; \
    grep -q '    _buildExtendedClipboardFlags(' core/rfb.js; \
    grep -q '    _requestRemoteResize() {' core/rfb.js; \
    grep -q 'const size = this._screenSize();' core/rfb.js; \
    grep -q 'id="noVNC_setting_resize"' vnc.html; \
    for name in readSetting writeSetting; do grep -q "export function $name(" app/webutil.js; done; \
    grep -q 'export default class Deflator' core/deflator.js

ARG VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/carlosalaniz/harbor-vm-image" \
      org.opencontainers.image.description="qemus/qemu with a viewer that shares the clipboard and follows the browser window" \
      org.opencontainers.image.version="${VERSION}"
