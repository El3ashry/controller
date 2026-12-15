# Controller Server

A lightweight, browser-based virtual Xbox 360 controller server that allows up to four mobile devices to connect and control virtual gamepads on a Windows PC over a local Wi-Fi network.

The server receives controller inputs from connected devices through WebSockets and translates them into virtual Xbox 360 controller inputs using ViGEmBus.

**ANY ISSUES OR BUGS PLEASE OPEN AN ISSUE OR IF YOU GOT A FEATURE REQUEST**
![ScreenShot](https://github.com/El3ashry/controller/blob/main/img.png?raw=true)
## Features

- **Multi-Controller Support**
- **Browser-Based Controller:** Connect using a phone's browser without installing a mobile application.
- **Real-Time Input:** WebSocket communication for responsive controller input.
- **Xbox 360 Emulation:** Creates virtual Xbox 360 controllers recognized by Windows and compatible games.
- **Full Controller Support:** Buttons, D-pad, analog sticks, and triggers.
- **Rumble Feedback:** Forwards game vibration feedback to connected mobile devices.
- **Automatic Reconnection:** Players can reconnect without immediately losing their assigned controller slot.
- **Session Management:** Automatically releases disconnected player slots after 10 minutes.
- **QR Code Connection:** Displays a QR code for convenient connection from mobile devices.

## Requirements

- Windows 10 or Windows 11.
- [ViGEmBus Driver](https://github.com/nefarius/ViGEmBus/releases).
- A PC and mobile devices connected to the same local Wi-Fi network.

Node.js is only required when running the project from source. The standalone executable includes its own Node.js runtime.

## Installation

### Option 1: Standalone Executable

1. Download `Controller.exe`.
2. Install the ViGEmBus driver if it is not already installed.
3. Run `Controller.exe`.
4. Allow network access through Windows Firewall when prompted.
5. Scan the displayed QR code using your phone.

No Node.js installation is required.

### Option 2: Run From Source
If you want to do that i advise you otherwise this code will be the worst thing you'll ever see but at least it works so idc
Clone the repository:

```bash
git clone <repository-url>
cd controller
```

Install dependencies:

```bash
npm install
```

Start the server:

```bash
npm start
```

## Connecting a Device

1. Start the controller server on your PC.
2. Ensure your phone is connected to the same Wi-Fi network.
3. Scan the QR code displayed in the terminal.
4. Alternatively, open the displayed local IP address manually.

The controller interface will open directly in your mobile browser.

Each connected device is assigned its own virtual Xbox 360 controller.

## Configuration

The following settings can be modified in `main.js`:

| Setting | Default | Description |
|---|---:|---|
| `PORT` | `5000` | HTTP and WebSocket server port |
| `MAX_SLOTS` | `4` | Maximum simultaneous players |
| `SLOT_GRACE_MS` | `600000` | Time before an offline player's slot is released |

## Architecture

The project uses the following technologies:

- **Node.js:** Server-side runtime.
- **Express:** Serves the browser-based controller interface.
- **WebSocket (`ws`):** Handles real-time communication between devices and the server.
- **ViGEm Client:** Creates and manages virtual Xbox 360 controllers.
- **ViGEmBus:** Windows driver responsible for virtual gamepad emulation.
- **QR Code Terminal:** Generates QR codes for quick mobile connections.

### Communication Flow

```text
Mobile Device
     |
     | HTTP / WebSocket
     |
     v
Controller Server
     |
     v
ViGEm Client
     |
     v
ViGEmBus Driver
     |
     v
Windows Virtual Xbox 360 Controller
     |
     v
Games and Applications
```

## Important Notes

- ViGEmBus must be installed separately. Packaging the application into an executable does not include or install the driver.
- ViGEmBus is an end-of-life project. Its availability and compatibility may vary across Windows systems.
- The server is designed for local network use. Do not expose it directly to the public internet without implementing appropriate authentication and security protections.
- Windows Firewall must permit incoming connections on the configured port.
- If ViGEmBus is unavailable, the server can still serve the web interface, but physical virtual controller emulation will not work.



