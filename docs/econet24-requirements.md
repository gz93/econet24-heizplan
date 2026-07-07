# ecoNET24 Automation Notes

## Goal

At 12:00, enable Mixer 1 / pump schedule when the actual mixer temperature is at least
1.0 C below the target mixer temperature.

Rule:

```text
if time == 12:00
and mixerTemp1 <= mixerSetTemp1 - 1.0
then enable mixer1TZ slot 12:00-12:30
```

## Observed Endpoints

Base host:

```text
https://www.econet24.com
```

Useful endpoints captured from the browser session:

```text
GET /service/getDeviceParams?uid=<uid>&_=<timestamp>
GET /service/getSchedule?uid=<uid>&_=<timestamp>
GET /service/saveSchedules?uid=<uid>&scheduleType=ecomaxSchedules&timeOfWeek=<day>&values=<csv>&scheduleDev=mixer1TZ&_=<timestamp>
```

Authentication appears to be browser-session based. Requests work from an authenticated
browser session and should use the existing session cookies.

## Temperature Inputs

`getDeviceParams` returns `curr` with the values needed for the first automation rule:

```json
{
  "curr": {
    "mixerTemp1": 49.701202392578125,
    "mixerSetTemp1": 50,
    "mixerPumpWorks1": true
  }
}
```

Relevant fields:

```text
mixerTemp1      actual temperature for Mixer 1
mixerSetTemp1   target temperature for Mixer 1
mixerPumpWorks1 current pump/activity state for Mixer 1
```

## Schedule Encoding

`getSchedule` returns `schedules.ecomaxSchedules.mixer1TZ`.

Observed shape:

```text
7 day rows * 6 bytes = 48 bits per day
1 settings row        = 4 bytes
```

Because 48 bits represent 24 hours, each bit is a 30-minute slot.

Bit order is most-significant-bit first inside each byte. Slot index:

```text
slot = hour * 2 + (minute >= 30 ? 1 : 0)
```

So 12:00 is slot `24`.

Current `mixer1TZ` schedule decoded from capture after adding the Friday slot:

```text
0: 06:00-09:30, 17:30-21:30
1: 06:30-10:30, 18:00-22:00
2: 06:30-09:30, 18:00-21:30
3: 06:00-09:30, 18:00-22:00
4: 06:00-08:30, 14:30-22:30
5: 06:00-10:00, 18:30-22:00
6: 06:00-09:00, 17:30-21:00
```

The screenshot's Thursday plan matches row `4`, which means ecoNET24 appears to use
Sunday-based day numbering:

```text
0 Sunday
1 Monday
2 Tuesday
3 Wednesday
4 Thursday
5 Friday
6 Saturday
```

The saved Friday change was captured as:

```text
timeOfWeek=5
old Friday bytes: [0, 15, 224, 0, 7, 240]
new Friday bytes: [0, 15, 240, 0, 7, 240]
changed bit: byte 2 XOR 16
effect: add the 09:30-10:00 slot
response: {"result": "OK"}
```

## Save Format

`saveSchedules` sends all 7 day rows plus the 4-byte settings row as a single flat CSV.

Observed example:

```text
values=0,15,224,0,31,224,...,1,17,0,20
```

For `mixer1TZ`, the final 4-byte row was:

```text
[1, 17, 0, 20]
```

The last value `20` matches the schedule reduction value shown in the captured schedule
payload. The UI screenshot showed `17` in the reduction box, so confirm this value during
the final write implementation before enabling live saves.

## Safety Requirements

Start in dry-run mode.

Live writes should only happen when all of these are true:

```text
current time window is exactly the configured rule window
fresh getDeviceParams response was received
mixerTemp1 and mixerSetTemp1 are numeric
mixerTemp1 <= mixerSetTemp1 - 1.0
current schedule can be decoded
target slot is currently off
no write happened in the last 30 minutes
```

Every live write should log:

```text
timestamp
actual temperature
target temperature
day index
slot index
old day bytes
new day bytes
save URL path without cookies
server response status/body preview
```
