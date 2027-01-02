# Invitation email worker

The admin bulk-invitation flow stores each personalized message and its delivery
state under `/invitationBatches/{batchId}`. The worker sends queued recipients,
updates batch progress, and pauses a batch when EmailJS reports exhausted
credits or a rate limit. Failed recipients remain available for retry from the
admin Interviews page.

## Run

Run exactly one worker instance to keep batch processing sequential:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\service-account.json"
$env:FIREBASE_DATABASE_URL = "https://<your-project>-default-rtdb.firebaseio.com"
$env:EMAILJS_SERVICE_ID = "<service-id>"
$env:EMAILJS_TEMPLATE_ID = "<template-id>"
$env:EMAILJS_PUBLIC_KEY = "<public-key>"
$env:EMAILJS_PRIVATE_KEY = "<private-key>"
npm run worker:run
```

The Firebase service account needs read/write access to the Realtime Database.
Keep credentials in environment variables or a secret manager, not in source
control. The worker refuses to simulate a successful send when EmailJS is not
configured.

## Deployment

Run the worker as a continuously available service (for example, Cloud Run or a
VM) with the credentials above. Deploying the web app alone does not run this
worker; batches stay queued until a worker is running.

The worker also continues to process legacy items under `/emailQueue`. New bulk
interview invitations are stored in the durable batch records so their progress
and failed recipients can be resumed safely.

Delivery is at-least-once: if the worker stops after the provider accepts a
message but before Firebase records success, the expired processing lease may
cause that recipient to be attempted again.

For large deployments, add Realtime Database `.indexOn: ["status"]` indexes to
`/invitationBatchStatus` and `/invitationBatches/$batchId/recipients`.
