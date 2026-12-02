/**
 * A typed command that opened a menu and was then cancelled never ran.
 * Leaving its line in the transcript makes the history read as if it did,
 * so the line is taken back out when the menu came back empty.
 *
 * The flag is set by the terminal when the last dialog resolved without a
 * choice. It is read after the command returns: a nested dialog that was
 * cancelled but whose parent still answered does not clear it, because the
 * parent resolves last.
 */
export async function runCommandEchoing(ui,run){
 if(!ui)return await run();
 ui.lastDialogCancelled=false;
 const result=await run();
 if(ui.lastDialogCancelled)ui.hideLastSubmittedCommand?.();
 return result;
}
