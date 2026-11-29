#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $EUID -eq 0 ]]; then
    echo "사용 방법: Pi 일반 계정에서 bash install-pi-service.sh <Pi의 사설 IPv4 주소> [--oled] [--joystick] [--pi-camera | --usb-camera] [--pc-solver]" >&2
    exit 2
fi

desk_host=$1
shift
desk_oled=false
desk_joystick=false
desk_camera=none
desk_pc_solver=false
for option in "$@"; do
    case "$option" in
        --oled) desk_oled=true ;;
        --joystick) desk_joystick=true ;;
        --pi-camera) desk_camera=pi ;;
        --usb-camera) desk_camera=usb ;;
        --pc-solver) desk_pc_solver=true ;;
        *) echo "알 수 없는 옵션: $option" >&2; exit 2 ;;
    esac
done
desk_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
desk_user=$(id -un)
desk_python="${DESK_MATE_PYTHON:-$HOME/embedded_project/.venv-flask/bin/python}"

if [[ ! $desk_dir =~ ^/[a-zA-Z0-9_./-]+$ || ! $desk_python =~ ^/[a-zA-Z0-9_./-]+$ || ! $desk_user =~ ^[a-zA-Z0-9_-]+$ ]]; then
    echo "Desk Mate와 Python 경로 및 사용자 이름을 확인하세요." >&2
    exit 2
fi

python3 - "$desk_host" <<'PY'
from ipaddress import IPv4Address, IPv4Network
import subprocess
import sys

try:
    address = IPv4Address(sys.argv[1])
except ValueError:
    sys.exit("Pi의 IPv4 주소를 입력하세요.")

private_networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
if not any(address in IPv4Network(network) for network in private_networks):
    sys.exit("Pi에 할당된 사설 IPv4 주소를 사용하세요.")

interfaces = subprocess.check_output(["ip", "-4", "-o", "address", "show"], text=True)
local_addresses = {line.split()[3].split("/")[0] for line in interfaces.splitlines()}
if str(address) not in local_addresses:
    sys.exit(f"{address}가 현재 Pi에 할당되어 있지 않습니다.")
PY

if [[ ! -f "$desk_dir/app.py" ]] || ! "$desk_python" -c "import flask"; then
    echo "Desk Mate 앱과 기존 Flask 가상환경을 확인하세요." >&2
    exit 1
fi
if [[ $desk_camera == pi ]] && ! command -v rpicam-vid >/dev/null; then
    echo "Pi 카메라에 필요한 rpicam-vid를 찾을 수 없습니다." >&2
    exit 1
fi
if [[ $desk_camera == usb ]] && ! command -v ffmpeg >/dev/null; then
    tools_path="$desk_dir/camera-tools"
    if [[ $(uname -m) != aarch64 || ! -f "$tools_path/ffmpeg" || ! -f "$tools_path/SHA256SUMS" ]]; then
        echo "USB 카메라에 FFmpeg가 필요합니다. USB 카메라용 ARM64 배포 ZIP을 사용하세요." >&2
        exit 1
    fi
    (cd "$tools_path" && sha256sum --strict -c SHA256SUMS && chmod u+x ffmpeg)
fi

desk_flags=()
if "$desk_pc_solver"; then desk_flags+=(--pc-solver); fi
desk_groups=()
desk_pythonpath=
desk_librarypath=
desk_udev_rules=()
desk_udev_devices=()
if "$desk_joystick"; then
    bundled_gpio=0
    if ! "$desk_python" -c "import RPi.GPIO, spidev" 2>/dev/null; then
        deps="$desk_dir/pi-deps"
        if [[ ! -f "$deps/SHA256SUMS" ]] ||
           ! "$desk_python" -c 'import platform, sys; sys.exit(platform.machine() != "aarch64" or sys.version_info[:2] != (3, 14))'; then
            echo "조이스틱용 라이브러리가 없습니다. 동봉 패키지는 ARM64 Python 3.14용입니다. 현재 Python: $desk_python" >&2
            exit 1
        fi
        (cd "$deps" && sha256sum --strict -c SHA256SUMS)
        desk_vendor="$desk_dir/.pi-hardware"
        for package in "$deps"/*.deb; do
            dpkg-deb -x "$package" "$desk_vendor"
        done
        desk_pythonpath="$desk_vendor/usr/lib/python3/dist-packages"
        desk_librarypath="$desk_vendor/usr/lib/aarch64-linux-gnu"
        PYTHONPATH="$desk_pythonpath" LD_LIBRARY_PATH="$desk_librarypath" "$desk_python" -c "import flask, RPi.GPIO, spidev"
        bundled_gpio=1
    fi
    dht_check='import adafruit_dht, board; from pulseio import PulseIn; assert board.D17 is not None'
    dht_pythonpath="$desk_dir/.pi-dht"
    if [[ -d "$dht_pythonpath" ]]; then
        desk_pythonpath="$dht_pythonpath${desk_pythonpath:+:$desk_pythonpath}"
    fi
    if ! BLINKA_SKIP_DEPENDENCY_CHECK=1 PYTHONPATH="$desk_pythonpath" LD_LIBRARY_PATH="$desk_librarypath" \
        "$desk_python" -c "$dht_check" 2>/dev/null; then
        dht_wheels="$desk_dir/pi-dht-wheels"
        if [[ ! -f "$dht_wheels/SHA256SUMS" ]]; then
            echo "DHT11 라이브러리를 가져올 수 없습니다. DHT11 포함 배포 ZIP을 사용하세요." >&2
            exit 1
        fi
        (cd "$dht_wheels" && sha256sum --strict -c SHA256SUMS)
        "$desk_python" -m pip install --no-index --only-binary=:all: --find-links "$dht_wheels" \
            --upgrade --target "$dht_pythonpath" \
            'adafruit-blinka==10.1.0' 'adafruit-circuitpython-dht==4.0.12' 'gpiod==2.6.0'
        if [[ "${desk_pythonpath%%:*}" != "$dht_pythonpath" ]]; then
            desk_pythonpath="$dht_pythonpath${desk_pythonpath:+:$desk_pythonpath}"
        fi
        BLINKA_SKIP_DEPENDENCY_CHECK=1 PYTHONPATH="$desk_pythonpath" LD_LIBRARY_PATH="$desk_librarypath" \
            "$desk_python" -c "$dht_check"
    fi
    gpio_devices=(/dev/gpiochip0 /dev/spidev0.0)
    if [[ $bundled_gpio -eq 0 && -c /dev/gpiomem ]]; then
        gpio_devices+=(/dev/gpiomem)
    fi
    for device in "${gpio_devices[@]}"; do
        if [[ ! -c "$device" ]]; then
            echo "Desk Mate에 필요한 $device 장치를 찾을 수 없습니다." >&2
            exit 1
        fi
        device_group=$(stat -c '%G' "$device")
        device_mode=$(stat -c '%a' "$device")
        if [[ $device_group =~ ^(gpio|spi|dialout)$ ]] && (( (8#$device_mode & 0060) == 0060 )); then
            desk_groups+=("$device_group")
        else
            desk_udev_rules+=("KERNEL==\"${device##*/}\", GROUP=\"desk-mate-hw\", MODE=\"0660\"")
            desk_udev_devices+=("$device")
        fi
    done
    desk_flags+=(--joystick)
fi

unit_file=$(mktemp)
trap 'rm -f -- "$unit_file"' EXIT
if (( ${#desk_udev_rules[@]} )); then
    if ! getent group desk-mate-hw >/dev/null; then
        sudo groupadd --system desk-mate-hw
    fi
    printf '%s\n' "${desk_udev_rules[@]}" > "$unit_file"
    sudo install -m 0644 "$unit_file" /etc/udev/rules.d/99-desk-mate-gpio-spi.rules
    sudo udevadm control --reload
    for device in "${desk_udev_devices[@]}"; do
        sudo udevadm trigger --action=add --sysname-match="${device##*/}"
    done
    sudo udevadm settle --timeout=5
    desk_groups+=(desk-mate-hw)
fi
if "$desk_oled"; then
    if [[ ! -c /dev/i2c-1 ]]; then
        echo "OLED에 필요한 /dev/i2c-1을 찾을 수 없습니다." >&2
        exit 1
    fi
    if ! getent group i2c >/dev/null; then
        sudo groupadd --system i2c
    fi
    printf '%s\n' 'SUBSYSTEM=="i2c-dev", KERNEL=="i2c-1", GROUP="i2c", MODE="0660"' > "$unit_file"
    sudo install -m 0644 "$unit_file" /etc/udev/rules.d/99-desk-mate-oled.rules
    sudo udevadm control --reload
    sudo udevadm trigger --action=add --subsystem-match=i2c-dev --sysname-match=i2c-1
    sudo udevadm settle --timeout=5
    desk_flags+=(--oled)
    desk_groups+=(i2c)
fi
if [[ $desk_camera == pi ]]; then
    printf '%s\n' 'SUBSYSTEM=="dma_heap", KERNEL=="default_cma_region|linux,cma|vidbuf_cached", GROUP="video", MODE="0660"' > "$unit_file"
    sudo install -m 0644 "$unit_file" /etc/udev/rules.d/99-desk-mate-camera.rules
    sudo udevadm control --reload
    sudo udevadm trigger --action=add --subsystem-match=dma_heap
    sudo udevadm settle --timeout=5
    desk_groups+=(video)
    desk_flags+=(--pi-camera)
fi
if [[ $desk_camera == usb ]]; then
    desk_groups+=(video)
    desk_flags+=(--usb-camera)
fi
group_directive=
if [[ -n "${desk_groups[*]}" ]]; then
    group_directive="SupplementaryGroups=${desk_groups[*]}"
fi

cat > "$unit_file" <<EOF
[Unit]
Description=Desk Mate
Wants=network-online.target
After=network-online.target

[Service]
User=$desk_user
WorkingDirectory=$desk_dir
ExecStart=$desk_python $desk_dir/app.py --host $desk_host --port 8802 ${desk_flags[*]}
Environment=BLINKA_SKIP_DEPENDENCY_CHECK=1
Environment=PYTHONPATH=$desk_pythonpath
Environment=LD_LIBRARY_PATH=$desk_librarypath
$group_directive
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo install -m 0644 "$unit_file" /etc/systemd/system/desk-mate.service
sudo systemctl daemon-reload
sudo systemctl enable desk-mate.service
sudo systemctl restart desk-mate.service

if "$desk_python" - "$desk_host" "$desk_joystick" "$desk_camera" <<'PY'
import json
import sys
import time
from urllib.request import build_opener, ProxyHandler

url = f"http://{sys.argv[1]}:8802"
expect_joystick = sys.argv[2] == "true"
expect_camera = sys.argv[3] != "none"
opener = build_opener(ProxyHandler({}))
deadline = time.monotonic() + 34
service_ready = False
first_sample = None
climate_ready = not expect_joystick
camera_ready = not expect_camera
while time.monotonic() < deadline:
    try:
        with opener.open(url + "/api/desk", timeout=1) as response:
            status = json.load(response)
            if not expect_joystick or (status.get("joystick") or {}).get("x") is not None:
                if not service_ready:
                    print(f"Desk Mate 실행 확인: {url}", flush=True)
                    service_ready = True
                climate = status.get("climate")
                sample = status.get("climateSample")
                if not climate_ready and climate is not None and sample is not None:
                    if first_sample is None:
                        first_sample = sample
                    elif sample - first_sample >= 12000:
                        print(f"DHT11 연속 수신 확인: {climate['temp']} °C / {climate['humidity']} %", flush=True)
                        climate_ready = True
    except OSError:
        pass
    if service_ready and not camera_ready:
        try:
            with opener.open(url + "/api/camera.jpg", timeout=2) as response:
                jpeg = response.read()
            if jpeg.startswith(b"\xff\xd8") and jpeg.endswith(b"\xff\xd9"):
                print(f"라파 카메라 영상 확인: JPEG {len(jpeg)} bytes", flush=True)
                camera_ready = True
        except OSError:
            pass
    if service_ready and climate_ready and camera_ready:
        sys.exit(0)
    time.sleep(0.5)
if service_ready:
    if not climate_ready:
        print("DHT11 연속 수신을 확인하지 못했습니다.", file=sys.stderr)
    if not camera_ready:
        print("라파 카메라 영상을 받지 못했습니다.", file=sys.stderr)
    sys.exit(3)
sys.exit("Desk Mate의 실행 상태 또는 조이스틱 ADC 값을 확인하지 못했습니다.")
PY
then
    exit 0
else
    result=$?
    if [[ $result -eq 3 ]]; then
        sudo journalctl -u desk-mate.service -b -n 14 --no-pager -g 'DHT11|libgpiod|gpiochip|camera|dmaHeap|웹캠|video4linux|v4l2'
        exit 3
    fi
    systemctl status desk-mate.service --no-pager
    exit "$result"
fi
