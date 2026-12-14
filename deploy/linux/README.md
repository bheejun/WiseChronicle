# WiseChronicle Linux installation package

Customer-controlled, single-host deployment for Ubuntu Server 24.04 LTS x86_64.
See [installation](docs/linux-installation.md), [operating policy](docs/operating-policy.md),
and [capacity planning](docs/capacity-planning.md) in the generated archive.
In a source checkout these documents are in the repository `docs/` directory.
See [collection, object modeling and publication](docs/resource-studio.md) for the optional
`python3 wc-collect.py` forwarding and polling tool included in the archive.

The source archive requires an explicit image build on a connected Linux Docker host.
Use `export-images` and `load-images` to transfer images to an offline customer host.
Customer data and secrets are never included in the release archive.

```bash
sudo ./wcctl init --host wc.company.internal --bind-ip 10.0.0.10 \
  --cert /secure-input/fullchain.pem --key /secure-input/server.key
sudo ./wcctl check
sudo ./wcctl build
sudo ./wcctl up
sudo ./wcctl status
```

Default persistent configuration: `/opt/wisechronicle`. Initial account: `admin`.
Read its generated password from `/opt/wisechronicle/secrets/admin-password` locally.
All operations accept `--state-dir PATH` before the subcommand.
`up` recreates containers without pulling images. `down` retains all data volumes.

This is a preview package. Linux runtime and capacity acceptance tests are required before commercial rollout.
