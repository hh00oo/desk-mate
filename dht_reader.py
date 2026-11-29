import json
import logging
import time


def main():
    import adafruit_dht
    import board

    sensor = adafruit_dht.DHT11(board.D17, use_pulseio=True)
    failures = 0
    try:
        while True:
            try:
                temperature, humidity = sensor.temperature, sensor.humidity
                if temperature is None or humidity is None:
                    raise RuntimeError("empty measurement")
                print(json.dumps({"temp": temperature, "humidity": humidity}), flush=True)
                failures = 0
            except RuntimeError as exc:
                failures += 1
                if failures == 3:
                    logging.warning("DHT11 GPIO17 PulseIn read failed 3 times: %s", exc)
                    return 1
            time.sleep(3)
    finally:
        sensor.exit()


if __name__ == "__main__":
    raise SystemExit(main())
