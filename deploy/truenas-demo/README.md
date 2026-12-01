# TrueNAS APEX demo deployment

Deployed November 6, 2026 Pacific time to brady@192.168.1.214, SCALE 27.0.0-RC.1, Docker 29.0.4. Existing SSH key and passwordless sudo worked. No password was saved by this deployment.

Docker Compose project: apex-hub-demo. Files and persistent hub data: /mnt/tank/apps/apex-hub-demo. Hub image: apex-hub-demo:0.17.1, built from the published apex-agent-cli@0.17.1 package using Node 22. No host ports or Docker socket mounts. The hub listens on loopback within its container; cloudflared shares that network namespace. Hub and tunnel run with restart unless-stopped. This is a Docker Compose deployment, not registered in the TrueNAS Apps UI.

Public demo endpoint: https://scenic-chrome-doug-treasury.trycloudflare.com

Cloudflare Quick Tunnel is temporary. A tunnel restart may assign a different endpoint, requiring reconnection/invitations. Use a named tunnel and stable hostname for ongoing use. Deleting/recreating containers does not delete the bind-mounted hub data. Do not delete data as a troubleshooting step.

Verified: container startup, public HTTPS connection with certificate verification, authenticated room creation and status access from the owner's Windows PC. A second person's PC and live agent invocation have not been tested. No model API calls were made.

Local project: C:/projects/apex-demo
Local room: APEX Friend Demo
Local vault: C:/projects/apex-demo/APEX-Vault
Owner token: NAS data/hub-owner-token, never placed in this document. Local room credentials stored through APEX's normal encrypted credential store. Generate the friend's single-use invitation with /room invite member shortly before joining; it expires.

Owner:

    apex C:\projects\apex-demo
    /room invite member
    /group

Friend (Node 22+ and Windows for current room credential storage):

    npm install --global apex-agent-cli
    apex
    /room join
    /group

Paste invitation at hidden prompt. Each person opts into agent usage separately with /group pool. Shared room messages are synchronized to local vault notes; arbitrary vault Markdown files are not automatically mirrored.

NAS stop (preserves data):

    cd /mnt/tank/apps/apex-hub-demo
    sudo docker compose -p apex-hub-demo stop

NAS start:

    cd /mnt/tank/apps/apex-hub-demo
    sudo docker compose -p apex-hub-demo up -d

Resolved tunnel image at deployment: cloudflare/cloudflared@sha256:4955524aeaa379e154023d5a027c250f7b35041a2e7e950cf13f144bc9b9c5ba
