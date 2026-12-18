export type TaskLinkFailure='invalid_url'|'missing_cta'|'schema_missing'|'not_issued'|'issuer_unavailable';
const reasons:Record<TaskLinkFailure,string>={
 invalid_url:'Task mail link invalid; check queue portal URL',
 missing_cta:'Task mail template lacks the task CTA',
 schema_missing:'Task mail link migration missing; install scoped link schema',
 not_issued:'Task mail link not issued; verify active assignment and claimed recipient',
 issuer_unavailable:'Task mail link issuer unavailable; check database connection'
};
export class TaskLinkPreparationError extends Error {
 constructor(readonly reason:TaskLinkFailure){super(reasons[reason]);this.name='TaskLinkPreparationError'}
 get retryable(){return this.reason==='issuer_unavailable'}
}
