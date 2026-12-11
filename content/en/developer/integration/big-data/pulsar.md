---
title: "Apache Pulsar"
description: "Offload cold Apache Pulsar topic backlogs from BookKeeper to a RustFS bucket using tiered storage."
---

This guide connects [Apache Pulsar](https://github.com/apache/pulsar) to **RustFS** through its tiered-storage S3 offloader. You will run a standalone broker configured to offload to a RustFS bucket, produce messages, trigger a ledger offload, and read the offloaded messages back from the bucket. The workflow was verified with `apachepulsar/pulsar-all:4.0.4` offloading a topic to RustFS and serving cold reads from it.

You need Docker. This deployment is intended for local integration testing, not production.

## Architecture

```mermaid
flowchart LR
	Producer["pulsar-client produce"] --> Broker["Pulsar standalone"]
	Broker -->|"hot ledgers"| BK["BookKeeper"]
	Broker -->|"offload ledgers"| RustFS["RustFS :9000"]
	Consumer["pulsar-client consume"] -->|"cold reads"| Broker
```

Closed ledgers are uploaded to the bucket as `<offloader-id>-ledger-<n>` data objects along with a small `-index` object. The broker reads them back transparently when consumers request messages no longer retained in BookKeeper.

## 1. Start the standalone broker with offloading

The standard `apachepulsar/pulsar` image omits the offloader packages and fails with `No offloader found for driver 'S3'` — use the `pulsar-all` image, which bundles them. The command below starts the broker with a modest heap limit:

```bash
docker run -d --name pulsar -p 6650:6650 -p 8080:8080 \
  -e ACCESS_KEY_ID=<your-access-key> \
  -e ACCESS_KEY_SECRET=<your-secret-key> \
  -e PULSAR_MEM="-Xms512m -Xmx512m" \
  --entrypoint bash apachepulsar/pulsar-all:4.0.4 -c '
    sed -i -e "s|^managedLedgerMaxEntriesPerLedger=.*|managedLedgerMaxEntriesPerLedger=100|" \
           -e "s|^managedLedgerMinLedgerRolloverTimeMinutes=.*|managedLedgerMinLedgerRolloverTimeMinutes=1|" \
           /pulsar/conf/standalone.conf
    printf "\nmanagedLedgerOffloadDriver=S3\nmanagedLedgerOffloadBucket=my-bucket\nmanagedLedgerOffloadServiceEndpoint=http://<your-rustfs-endpoint>:9000\nmanagedLedgerOffloadRegion=us-east-1\n" >> /pulsar/conf/standalone.conf
    exec bin/pulsar standalone -nss
  '
```

The two `managedLedger*` edits reduce ledger size and rollover time so a rollover occurs quickly during testing; the appended block enables offloading.

:::note[Driver S3 reads managedLedgerOffload* keys, not s3ManagedLedgerOffload*]

For the `S3` driver, the offloader reads the generic `managedLedgerOffloadBucket`, `managedLedgerOffloadServiceEndpoint`, and `managedLedgerOffloadRegion` keys. The `s3ManagedLedgerOffload*` keys apply only to the `aws-s3` driver and are ignored here — using them causes the offloader to fail with `NullPointerException: endpoint`. The same applies to credentials: the `S3` driver reads `ACCESS_KEY_ID` and `ACCESS_KEY_SECRET` rather than the standard `AWS_*` environment variables.

:::

Wait for the broker:

```bash
docker logs -f pulsar 2>&1 | grep -m1 "The ledger offloader was created"
```

## 2. Produce messages and keep the topic alive

Topics without subscriptions are removed by inactive-topic cleanup within minutes, which interrupts the test. Produce an initial batch of messages, then create a durable subscription to keep the topic active:

```bash
docker exec pulsar bin/pulsar-client produce -m "hello rustfs offload" -n 300 \
  persistent://public/default/rustfs-test
```

```text
300 messages successfully produced
```

```bash
timeout 30 docker exec pulsar bin/pulsar-client consume -s keepalive -n 1 -p Earliest \
  persistent://public/default/rustfs-test
```

## 3. Roll a ledger and trigger the offload

A ledger rolls over only when a write arrives after `managedLedgerMinLedgerRolloverTimeMinutes` has elapsed — rollover is triggered on write, not in the background. Wait at least one minute, produce another batch to trigger rollover, then offload everything older than the most recent kilobyte:

```bash
sleep 65
docker exec pulsar bin/pulsar-client produce -m "rollover" -n 120 \
  persistent://public/default/rustfs-test
docker exec pulsar bin/pulsar-admin topics offload -s 1K \
  persistent://public/default/rustfs-test
```

```text
Offload triggered for persistent://public/default/rustfs-test for messages before 11:0:-1
```

Wait for the offload to finish:

```bash
sleep 30
docker exec pulsar bin/pulsar-admin topics offload-status \
  persistent://public/default/rustfs-test
```

```text
Offload was a success
```

Verify that the ledger data and index objects were written to the bucket root in RustFS:

```bash
aws s3 ls s3://my-bucket/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000 | grep ledger
```

```text
2026-10-25 02:34:49      21057 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9
2026-10-25 02:34:49        214 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9-index
```

## 4. Read the offloaded messages back

Consume from the earliest position with a fresh subscription. Because the first ledger now exists only in RustFS, the broker serves those messages as cold reads from the bucket:

```bash
timeout 90 docker exec pulsar bin/pulsar-client consume -s coldread -n 420 -p Earliest \
  persistent://public/default/rustfs-test 2>&1 | grep -c "^-----"
```

```text
420
```

All 420 messages are returned: 300 from the offloaded ledger in RustFS and 120 from the active ledger in BookKeeper.

![Pulsar offloaded ledger objects in the RustFS Console](./images/rustfs-pulsar-offload.png)

## 5. Stop or reset

To tear down the broker while keeping the bucket objects:

```bash
docker rm -f pulsar
```

To delete the offloaded ledgers:

```bash
aws s3 rm s3://my-bucket/ --recursive --exclude "*" --include "*ledger*" \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Troubleshooting

### `No offloader found for driver 'S3'. Please make sure you dropped the offloader nar packages`

The image does not include the offloader NARs. Use `apachepulsar/pulsar-all` as shown in step 1.

### `NullPointerException: endpoint` when offloading

The offloader did not find a service endpoint because the `managedLedgerOffload*` keys are missing or were specified with the `s3ManagedLedgerOffload*` names used by the `aws-s3` driver. Append the exact configuration block from step 1 and restart the broker.

### `Couldn't get the access key id.` in the broker log

The `S3` driver does not read `AWS_ACCESS_KEY_ID`. Set `ACCESS_KEY_ID` and `ACCESS_KEY_SECRET` on the broker container.

### `Topic ... not found` during the demo

Inactive-topic cleanup deleted the topic because it had no subscription. Rerun step 2 and keep the `keepalive` subscription in place.

### `Offload was a success` but no objects appear

Only closed ledgers exceeding the size threshold are offloaded, and a ledger rolls over on the next write after the minimum rollover interval has elapsed. Produce another batch, then retry the offload.

## Next steps

- Review the [S3 compatibility notes](/administration/protocols/s3) before enabling automatic offload thresholds on namespaces.
- Create dedicated production credentials with [Access Key Management](/security-compliance/iam/access-token).
- See the [Pulsar tiered storage documentation](https://pulsar.apache.org/docs/next/cookbooks-tiered-storage/) for namespace thresholds, retention policies, and multi-node brokers against the same bucket.
