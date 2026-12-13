#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_PATH="$PROJECT_DIR/雀道 Riichi Dojo.app"
CONTENTS="$APP_PATH/Contents"
MACOS="$CONTENTS/MacOS"
RESOURCES="$CONTENTS/Resources"

rm -rf "$APP_PATH"
mkdir -p "$MACOS" "$RESOURCES"

cat > "$CONTENTS/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>雀道 Riichi Dojo</string>
  <key>CFBundleExecutable</key>
  <string>launcher</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>local.riichidojo.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>雀道 Riichi Dojo</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
PLIST

cat > "$MACOS/launcher" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:\$PATH"

PROJECT_DIR="$PROJECT_DIR"
URL="http://127.0.0.1:8765"
PID_FILE="\$PROJECT_DIR/data/server.pid"
LOG_FILE="\$PROJECT_DIR/data/server.log"

mkdir -p "\$PROJECT_DIR/data"

if curl -sf "\$URL/api/engines" >/dev/null 2>&1; then
  open "\$URL"
  exit 0
fi

cd "\$PROJECT_DIR"
nohup "\$PROJECT_DIR/.venv/bin/uvicorn" backend.main:app --host 127.0.0.1 --port 8765 >>"\$LOG_FILE" 2>&1 </dev/null &
SERVER_PID=\$!
echo "\$SERVER_PID" > "\$PID_FILE"

for _ in \$(seq 1 35); do
  if curl -sf "\$URL/api/engines" >/dev/null 2>&1; then
    osascript -e 'display notification "本地日麻服务已就绪 (127.0.0.1:8765)" with title "雀道 Riichi Dojo"' >/dev/null 2>&1 || true
    open "\$URL"
    exit 0
  fi
  sleep 0.3
done

osascript -e 'display alert "雀道 Riichi Dojo 启动失败" message "请检查 data/server.log 查看详细报错。"' >/dev/null 2>&1 || true
exit 1
EOF

chmod +x "$MACOS/launcher"

# Generate a crisp native macOS AppIcon.icns (green felt rounded tile with bold golden 雀) using macOS Python/AppKit or Swift
TMP_ICON_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_ICON_DIR"' EXIT

if command -v swift >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET="$TMP_ICON_DIR/AppIcon.iconset"
  mkdir -p "$ICONSET"
  swift - "$TMP_ICON_DIR/icon_1024.png" <<'SWIFT'
import AppKit
import Foundation

let outPath = CommandLine.arguments[1]
let size = NSSize(width: 1024, height: 1024)
let img = NSImage(size: size)
img.lockFocus()

// Deep Tenhou emerald felt rounded squircle background
let bgRect = NSRect(x: 40, y: 40, width: 944, height: 944)
let bgPath = NSBezierPath(roundedRect: bgRect, xRadius: 210, yRadius: 210)
let grad = NSGradient(starting: NSColor(calibratedRed: 0.09, green: 0.36, blue: 0.29, alpha: 1.0),
                      ending: NSColor(calibratedRed: 0.04, green: 0.16, blue: 0.13, alpha: 1.0))!
grad.draw(in: bgPath, angle: -90)

// Subtle gold rim
NSColor(calibratedRed: 0.85, green: 0.68, blue: 0.28, alpha: 0.85).setStroke()
bgPath.lineWidth = 18
bgPath.stroke()

// Ivory Mahjong tile card in center
let tileRect = NSRect(x: 242, y: 155, width: 540, height: 714)
let tileBackRect = NSRect(x: 242, y: 125, width: 540, height: 714)
NSColor(calibratedRed: 0.78, green: 0.54, blue: 0.14, alpha: 1.0).setFill()
NSBezierPath(roundedRect: tileBackRect, xRadius: 68, yRadius: 68).fill()

let tilePath = NSBezierPath(roundedRect: tileRect, xRadius: 68, yRadius: 68)
let tileGrad = NSGradient(starting: NSColor(calibratedRed: 1.0, green: 0.99, blue: 0.96, alpha: 1.0),
                          ending: NSColor(calibratedRed: 0.93, green: 0.90, blue: 0.83, alpha: 1.0))!
tileGrad.draw(in: tilePath, angle: -90)

// Bold crimson Chun-inspired "雀" calligraphy glyph
let attrs: [NSAttributedString.Key: Any] = [
    .font: NSFont(name: "PingFangSC-Semibold", size: 420) ?? NSFont.boldSystemFont(ofSize: 420),
    .foregroundColor: NSColor(calibratedRed: 0.78, green: 0.11, blue: 0.13, alpha: 1.0),
]
let glyph = NSString(string: "雀")
let textSize = glyph.size(withAttributes: attrs)
let textPt = NSPoint(x: tileRect.midX - textSize.width / 2, y: tileRect.midY - textSize.height / 2 + 18)
glyph.draw(at: textPt, withAttributes: attrs)

img.unlockFocus()

if let tiff = img.tiffRepresentation,
   let rep = NSBitmapImageRep(data: tiff),
   let png = rep.representation(using: .png, properties: [:]) {
    try png.write(to: URL(fileURLWithPath: outPath))
}
SWIFT

  for sz in 16 32 128 256 512; do
    sips -z $sz $sz "$TMP_ICON_DIR/icon_1024.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z $sz2 $sz2 "$TMP_ICON_DIR/icon_1024.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$RESOURCES/AppIcon.icns"
fi

echo "✅ Built macOS App bundle: $APP_PATH"
