// "Week starts on" (Settings): 0 = Sunday, 1 = Monday. Stored per device.
export function weekOpts() {
  try { return { weekStartsOn: localStorage.getItem('tracku_week_start') === '1' ? 1 : 0 } } catch { return { weekStartsOn: 0 } }
}
