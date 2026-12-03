import {createHash} from 'node:crypto';
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function privatePath(file){return /(^|[\\/])(\.git|\.apex(?:[-.][^\\/]*)?|\.apex-cli|\.secrets|\.obsidian|node_modules|APEX-Vault|Private|Outbox|\.env(?:\.[^\\/]*)?|credentials(?:\.[^\\/]*)?|auth-token|room-secrets.enc.json|hub-owner-token|remote-control.json|accounts.json|.apex-vault.json|id_rsa|id_ed25519|\.netrc|_netrc|\.npmrc|\.pypirc|\.git-credentials|\.dockercfg|\.htpasswd|secrets\.(?:json|ya?ml)|[^\\/]*\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx)(?:\.[^\\/]*)?)([\\/]|$)/i.test(file)||/(^|[\\/])APEX-Vault[\\/]Private([\\/]|$)/i.test(file);}
// Secrets decrypted for use are registered here so every scrub() call site
// covers them, including export/persistence code that never sees the
// credential runtime. Bounded: short garbage is ignored, oldest entry drops.
const registered=new Set();
export function registerSecret(value){if(typeof value==='string'&&value.length>=8&&value.length<=8192&&!registered.has(value)){if(registered.size>=64)registered.delete(registered.values().next().value);registered.add(value);}return value;}
// Untrusted server/CLI text hygiene: strip ANSI CSI/OSC sequences (and a bare
// ESC) plus C0 controls except newline and tab, so errors cannot restyle or
// spoof terminal output.
export function cleanText(value){return String(value).replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');}
// Token shapes carry their vendor prefix and their real minimum length, so a
// fixed key is removed while prose that merely starts with the prefix is not.
// '\b' cannot open before a '-' (both are non-word), so xox- and glpat- forms
// are anchored with a lookbehind instead.
const TOKEN_SHAPES='(?<![A-Za-z0-9])(?:sk-(?:or-v1-|ant-[\\w-]*-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|npm_[A-Za-z0-9]{24,}|hf_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,}|(?:AKIA|ASIA)[0-9A-Z]{16}|SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}|HRKU-[A-Za-z0-9_-]{24,}|eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}|x(?:ox[abposr]|app)-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}|[rs]k_(?:live|test)_[A-Za-z0-9]{16,})';
export function scrub(text){let value=String(text);for(const [key,secret] of Object.entries(process.env))if(/KEY|TOKEN|SECRET|PASSWORD/i.test(key)&&secret?.length>=10)value=value.split(secret).join('[REDACTED]');for(const secret of registered)value=value.split(secret).join('[REDACTED]');return value.replace(/-----BEGIN[ \t]+[A-Za-z0-9 ._-]*PRIVATE[ \t]+KEY[A-Za-z0-9 ._-]*-----[\s\S]*?(?:-----END[ \t]+[A-Za-z0-9 ._-]*PRIVATE[ \t]+KEY[A-Za-z0-9 ._-]*-----|$)/gi,'[REDACTED]').replace(/\b([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s/]+@/g,'$1[REDACTED]@').replace(/([A-Za-z0-9_]{0,24}AWS[_-]?SECRET[_-]?(?:ACCESS[_-]?)?KEY["']?\s*[:=]\s*)(["']?)[A-Za-z0-9\/+=_.-]{16,}\2/gi,'$1$2[REDACTED]$2').replace(/([A-Za-z0-9_]{0,24}AWS[_-]?(?:SESSION|SECURITY)[_-]?TOKEN["']?\s*[:=]\s*)(["']?)[A-Za-z0-9\/+=_.-]{16,}\2/gi,'$1$2[REDACTED]$2').replace(new RegExp(TOKEN_SHAPES,'g'),'[REDACTED]');}

// Likely secrets, named by kind. The token shapes here are the ones scrub()
// removes; the extra shapes below are shapes only, so a warning can name them
// without changing what scrub() redacts.
const SECRET_SHAPES=[
 {kind:'provider-key',label:'provider API key',re:/\b(?:sk-(?:or-v1-|ant-[\w-]*-)?[A-Za-z0-9_-]{24,}|npm_[A-Za-z0-9]{24,}|hf_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})\b/g},
 {kind:'git-token',label:'GitHub token',re:/\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,})\b/g},
 {kind:'aws-key',label:'AWS access key',re:/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g},
 {kind:'url-credentials',label:'URL with credentials',re:/\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:@/]+:[^\s/]+@/g},
 {kind:'jwt',label:'JSON web token',re:/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g},
 {kind:'private-key',label:'private key',re:/-----BEGIN[ \t]+[A-Za-z0-9 ._-]*PRIVATE[ \t]+KEY[A-Za-z0-9 ._-]*-----/g},
 {kind:'aws-secret',label:'AWS secret access key',re:/[A-Za-z0-9_]{0,24}AWS[_-]?SECRET[_-]?(?:ACCESS[_-]?)?KEY["']?\s*[:=]/gi},
 {kind:'aws-session-token',label:'AWS session token',re:/[A-Za-z0-9_]{0,24}AWS[_-]?(?:SESSION|SECURITY)[_-]?TOKEN["']?\s*[:=]/gi},

 {kind:'slack-token',label:'Slack token',re:/(?<![A-Za-z0-9])x(?:ox[abposr]|app)-[A-Za-z0-9-]{10,}(?![A-Za-z0-9])/g},
 {kind:'stripe-key',label:'Stripe key',re:/(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{16,}(?![A-Za-z0-9])/g},
 {kind:'gitlab-token',label:'GitLab token',re:/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9])/g},
 {kind:'heroku-key',label:'Heroku API key',re:/(?<![A-Za-z0-9])HRKU-[A-Za-z0-9_-]{24,}(?![A-Za-z0-9])/g},
 {kind:'sendgrid-key',label:'SendGrid key',re:/(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g},
];

/** Likely secrets in text, named by kind. Never returns the secret itself. */
export function detectSecrets(text){
 const value=String(text||''),found=[];
 for(const shape of SECRET_SHAPES){
  shape.re.lastIndex=0;
  const matches=value.match(shape.re);
  if(matches&&matches.length)found.push({kind:shape.kind,label:shape.label,count:matches.length});
 }
 return found;
}

/** One short sentence naming what was found, without reproducing it. */
export function secretSummary(found){
 const list=Array.isArray(found)?found:[];
 if(!list.length)return 'No likely secret found.';
 const parts=list.map(f=>f.count>1?`${f.label} (${f.count} matches)`:f.label);
 return parts.join(', ');
}
export function portableMessage(message){return {id:message.id,role:message.role,content:scrub(typeof message.content==='string'?message.content:JSON.stringify(message.content)),createdAt:message.createdAt,author:message.author||null};}
