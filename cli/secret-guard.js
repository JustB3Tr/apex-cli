// Safe Paste: a credential-shaped message is noticed locally, before it leaves
// the machine. The check names the kind of secret and never reproduces it.
import {detectSecrets,secretSummary} from '../server/safe-content.js';

export const SECRET_ACTIONS={SEND:'send',EDIT:'edit',CANCEL:'cancel'};

/** What a message looks like, before anything is sent. */
export function inspectMessage(text){
 const found=detectSecrets(text);
 return {found,guarded:found.length>0,summary:secretSummary(found)};
}

/**
 * Ask before sending a message that looks like it carries a credential.
 * Returns one of SECRET_ACTIONS. Esc cancels: nothing is sent.
 */
export async function confirmSecretMessage(ui,text){
 const check=inspectMessage(text);
 if(!check.guarded)return SECRET_ACTIONS.SEND;
 const choice=await ui.dialog({
  title:'This message looks like a credential',
  description:'Found: '+check.summary+'. Sending it sends the secret to the provider and keeps it in the chat history.',
  path:['Safe Paste'],
  items:[
   {value:SECRET_ACTIONS.EDIT,label:'Edit before sending',description:'Return to the composer with this text so you can change it'},
   {value:SECRET_ACTIONS.SEND,label:'Send once anyway',description:'This one message is sent as written'},
   {value:SECRET_ACTIONS.CANCEL,label:'Do not send',description:'The message is discarded and nothing leaves the machine'},
  ],
 });
 return choice||SECRET_ACTIONS.CANCEL;
}
