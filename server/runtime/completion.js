// Execution receipts describe checks, not whether every user requirement is met.
export function unsupportedArtifactClaim(content, evidence = {}) {
 if (evidence.edits?.length || evidence.checks?.length) return false;
 return /\bI\s+(?:have\s+)?(?:created|saved|wrote|written)\b[^\n]{0,180}(?:\bfiles?\b|\.[a-z0-9]{1,8}\b)|\b(?:results|answers|files)\s+(?:are|were|have been)\s+(?:saved|written|created)\b/i.test(String(content));
}
export function completionAssessment(evidence = {}) {
 const latest = new Map();
 for (const check of evidence.checks || []) {
  if (check.command) latest.set(check.command, check);
 }
 const checks = [...latest.values()];
 const current = checks.filter(c => c.ran && c.sourceCurrent === true);
 const verificationStatus = evidence.unresolvedRequests?.length ? 'billing_unresolved'
  : current.some(c => !c.passed) ? 'checks_failed'
  : current.some(c => c.passed) ? 'checks_passed' : 'unverified';
 return {executionStatus:'finished', verificationStatus, behaviorVerified:false,
  currentChecks:current.length, statement:evidence.statement || 'No execution evidence recorded.'};
}
