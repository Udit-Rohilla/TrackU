// Reminders are sent by the server (supabase/functions/send-reminders), every
// minute, even when TrackU is closed. The app only sends the Settings test push.
export async function sendNtfyNotification(topic, title, body) {
  if (!topic) return false
  try {
    // JSON publish: the title goes in the body, not an HTTP header, because
    // headers can't carry emoji / non-Latin characters (fetch throws on them).
    const res = await fetch('https://ntfy.sh/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, title, message: body }),
    })
    return res.ok
  } catch {
    return false
  }
}
