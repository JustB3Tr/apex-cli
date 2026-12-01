import {createHash} from 'node:crypto';
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function privatePath(file){return /(^|[\\/])(\.git|\.apex(?:[-.][^\\/]*)?|\.apex-cli|\.secrets|\.obsidian|node_modules|APEX-Vault|Private|Outbox|\.env(?:\.[^\\/]*)?|credentials(?:\.[^\\/]*)?|auth-token|room-secrets.enc.json|hub-owner-token|remote-control.json|accounts.json|.apex-vault.json|id_rsa|id_ed25519)([\\/]|$)/i.test(file)||/(^|[\\/])APEX-Vault[\\/]Private([\\/]|$)/i.test(file);}
// Secrets decrypted for use are registered here so every scrub() call site
// covers them, including export/persistence code that never sees the
// credential runtime. Bounded: short garbage is ignored, oldest entry drops.
const registered=new Set();
export function registerSecret(value){if(typeof value==='string'&&value.length>=8&&value.length<=8192&&!registered.has(value)){if(registered.size>=64)registered.delete(registered.values().next().value);registered.add(value);}return value;}
// Untrusted server/CLI text hygiene: strip ANSI CSI/OSC sequences (and a bare
// ESC) plus C0 controls except newline and tab, so errors cannot restyle or
// spoof terminal output.
export function cleanText(value){return String(value).replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'');}
export function scrub(text){let value=String(text);for(const [key,secret] of Object.entries(process.env))if(/KEY|TOKEN|SECRET|PASSWORD/i.test(key)&&secret?.length>=10)value=value.split(secret).join('[REDACTED]');for(const secret of registered)value=value.split(secret).join('[REDACTED]');return value.replace(/\b(?:sk-(?:or-v1-|ant-[\w-]*-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|npm_[A-Za-z0-9]{24,}|hf_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,}|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g,'[REDACTED]');}
export function portableMessage(message){return {id:message.id,role:message.role,content:scrub(typeof message.content==='string'?message.content:JSON.stringify(message.content)),createdAt:message.createdAt,author:message.author||null};}
