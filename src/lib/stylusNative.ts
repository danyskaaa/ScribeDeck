import { Capacitor, registerPlugin } from '@capacitor/core'

/*
 * The Android shell's stylus bridge (StylusBridgePlugin): which broadcasts it listens for. The
 * defaults are standard Android / Bluetooth / S Pen actions; vendors' own pen intents aren't
 * published, so once found (e.g. `adb logcat` while squeezing the pen) they're added by name.
 */
interface StylusBridge {
  getBroadcastActions(): Promise<{ defaults: string[]; custom: string[] }>
  setBroadcastActions(o: { actions: string[] }): Promise<{ defaults: string[]; custom: string[] }>
}

const Native = registerPlugin<StylusBridge>('StylusBridge')

/** Only in the Android app. */
export const broadcastsAvailable = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

export const getBroadcastActions = () => Native.getBroadcastActions()
export const setBroadcastActions = (actions: string[]) => Native.setBroadcastActions({ actions })
