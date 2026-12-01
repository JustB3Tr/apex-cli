// Invitations contain the room key and a single-use join credential. Never put
// them in the normal interactive transcript; copy them from a private dialog.
export async function showPrivateInvitation(ui, invitation) {
  let copied = false;
  for (;;) {
    const action = await ui.dialog({
      title: 'Copy private invitation',
      description: copied
        ? 'Copied. Send it privately. Your friend opens /room join and presses F7. The invitation works once.'
        : 'Choose Copy invitation or press F6. Send it privately to your friend, who opens /room join and presses F7. It grants access to shared room history.',
      copyValue: invitation,
      items: [{ value: 'copy', label: 'Copy invitation' }, { value: true, label: 'Done' }],
    });
    if (action !== 'copy') return;
    try { await ui.clipboard.write(invitation); copied = true; }
    catch { throw Error('System clipboard unavailable. Use /room invite from a normal local terminal with clipboard support.'); }
  }
}

export const invitationWarning = (plain) => plain
  ? 'Anyone holding it can join once and read shared room history. Plain output will show the invitation and may be logged; share it privately.'
  : 'Anyone holding it can join once and read shared room history. The next screen lets you copy it privately.';
