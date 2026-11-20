// The name of this device for the reason of a version in the diagram history,
// for example "Saved in x-pdf on iPad 3fa9". The four characters of the device
// id tell two iPads apart. WHY no setting: the user asked for none (Q-A 2:1.5).
export function deviceLabel(deviceId: string, macApp: boolean): string {
  const kind = macApp ? "the Mac app" : navigator.maxTouchPoints > 1 ? "iPad" : "a browser"
  return `${kind} ${deviceId.slice(0, 4)}`
}
