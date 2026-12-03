# Easy End-to-End Guide (`mesh403-demo`)

A simple guide to understand and explain how every part of this demo works, using short sentences and easy words.

---

## 1. What Is Running? (6 Containers in 3 Separate Networks)

Think of this demo like a **secure office building with 3 locked rooms**:

```mermaid
flowchart LR
    User["Your Browser<br/>(localhost:8080)"] --> Deck

    subgraph Room1["Network 1: Front Door (mesh_edge)"]
        Deck["NGINX Web Server<br/>Shows slides & forwards /api/"]
        Gateway["Policy API (Node.js)<br/>Checks ID card & team name"]
    end

    subgraph Room2["Network 2: Private Back Room (mesh_internal - No Internet)"]
        Redis["Redis Queue<br/>Holds approved file jobs"]
        Worker["Transfer Worker (Node.js)<br/>Picks up & finishes file jobs"]
    end

    subgraph Room3["Network 3: Security Camera Room (mesh_obs)"]
        Prom["Prometheus (:9090)<br/>Collects numbers every 5 sec"]
        Graf["Grafana (:3000)<br/>Shows live charts"]
    end

    Deck -->|"1. Send request"| Gateway
    Gateway -->|"2. If OK, add job"| Redis
    Redis -->|"3. Take job"| Worker
    Worker -->|"4. Mark done"| Redis
    Prom -. "Read numbers" .-> Gateway
    Prom -. "Read numbers" .-> Worker
    Graf -->|"Show charts"| Prom
```

### Easy Way to Explain the 3 Rules Here
1. **Separate networks:** Your browser can only talk to NGINX. It can **never** reach Redis or the Worker directly.
2. **Private back room (`internal: true`):** Redis and the Worker have **no internet access** at all.
3. **Locked-down containers:** Every app runs as a **normal user (not root)**, cannot edit its own files (`read-only`), and has extra Linux permissions turned off.

---

## 2. Flow 1: Good Request (Allowed — HTTP `202`)

What happens when you click **"Send Valid File Transfer"** on Slide 6:

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as NGINX (:8080)
    participant G as Policy API (:3000)
    participant R as Private Redis
    participant W as Transfer Worker

    B->>N: Send file transfer (Good Token + Allowed Team)
    N->>G: Forward to Policy API
    G->>G: Check 1: Is the token right? YES
    G->>G: Check 2: Is the team allowed? YES
    G->>G: Create Trace ID + SHA-256 file fingerprint
    G->>R: Put job into Redis queue
    G-->>B: Reply 202 (Approved!)
    W->>R: Check queue every 1 second & pick up job
    W->>R: Add +1 to "Worker Completed" counter
    B->>G: Refresh live numbers on screen
```

### How to Say This Simply
> "When I send a valid request, NGINX passes it to the Policy API. The API checks the token and the team name. Because both are valid, it creates a SHA-256 fingerprint, puts the job into our private Redis queue, and returns 202. Then a separate Worker container picks up the job and finishes it in the background."

---

## 3. Flow 2: Bad Request (Blocked — HTTP `403`)

What happens when you click **"Test Bad Token (403)"** OR pick **`untrusted.external`**:

1. Browser sends the request to NGINX -> Policy API.
2. Policy API checks the token (safely using `timingSafeEqual`) and checks the team list.
3. One of them is wrong -> **Policy API blocks it right away with HTTP `403`**.
4. **Zero-Trust proof:** The bad request **never enters Redis** and **never reaches the Worker**.
5. The API adds `+1` to the **Blocked (403)** counter so Grafana shows the attack immediately.

### How to Say This Simply
> "If the token is wrong or the team is not on the allowed list, the Policy API stops it right at the door with HTTP 403. It never touches our private queue or worker, and the blocked attempt shows up live in Grafana."

---

## 4. Flow 3: Live Monitoring (Prometheus + Grafana)

How live graphs appear at **http://localhost:3000** without clicking anything:

1. **Both apps share live numbers** at `/metrics` (how many requests were Allowed, Blocked, or Completed by the Worker).
2. **Prometheus (`:9090`)** reads those `/metrics` pages automatically **every 5 seconds** (`monitoring/prometheus.yml`).
3. **Grafana (`:3000`)** connects to Prometheus automatically and opens our ready-made dashboard (`mesh403-dashboard.json`) with **no login needed** for this local demo.

### How to Say This Simply
> "Both the API and the Worker expose Prometheus metrics. Prometheus scrapes them every 5 seconds, and Grafana loads my pre-built dashboard automatically so the team can watch allow counts, blocked requests, and worker speed in real time."

---

## 5. Flow 4: Zero Downtime (Why File Transfers Do Not Break)

When we update the app in production, we do not want to cut off a big file transfer halfway:

- **`/healthz` (Is the app alive?):** If the app crashes, Kubernetes restarts it.
- **`/readyz` (Is the app ready for traffic?):** Checks if Redis is reachable. If Redis is down or the app is shutting down, Kubernetes stops sending new users to this pod.
- **Safe shutdown (`preStop` + `SIGTERM`):** Before stopping a pod, Kubernetes waits 5 seconds (`preStop`), then sends `SIGTERM`. Our code stops taking new work, finishes the active file transfer, and then shuts down cleanly.
- **`PodDisruptionBudget` (`minAvailable: 2`):** Tells Kubernetes to always keep at least 2 pods running during server updates.

### How to Say This Simply
> "To avoid broken file transfers during updates, I use readiness checks, a 5-second preStop pause, graceful SIGTERM shutdown in the app, and a PodDisruptionBudget so at least 2 pods always stay online."

---

## 6. Flow 5: From Git Push to Production Kubernetes (The Blueprint Files)

Here is how all the files in this folder connect in a real company setup:

```mermaid
flowchart LR
    A["1. Push Code<br/>(Git)"] --> B["2. CI Security Checks<br/>(ci/github-actions-ssdlc.yml)"]
    B --> C["3. Save Docker Image<br/>(terraform/main.tf -> AWS ECR)"]
    C --> D["4. Auto-Sync to K8s<br/>(gitops/argocd-application.yaml)"]
    D --> E["5. Locked-Down Pods<br/>(k8s/*.yaml)"]
    S["AWS Secrets Manager"] -. "Loads passwords safely" .-> E
```

| Step | File | Easy Explanation |
| :--- | :--- | :--- |
| **1. Cloud Setup** | `terraform/main.tf` | Creates an encrypted AWS ECR image registry. Saves Terraform state in S3 with locking so teammates do not overwrite each other. |
| **2. CI Security** | `ci/github-actions-ssdlc.yml` | Runs Gitleaks (find leaked passwords), Checkov (check K8s/Terraform safety), builds the Docker image, and runs Trivy (warns on dev, blocks on `main`). |
| **3. GitOps Deploy** | `gitops/argocd-application.yaml` | ArgoCD watches Git and updates Kubernetes automatically. If someone edits the cluster by hand, `selfHeal` fixes it back to match Git. |
| **4. Pod Firewall** | `k8s/networkpolicy-zero-trust.yaml` | Blocks all pod traffic by default, then allows only NGINX -> API -> Redis and DNS. |
| **5. Safe Pods & Secrets** | `k8s/deployment-governance.yaml` | Runs as non-root with read-only files, health probes, PDB, safe shutdown, and pulls passwords from AWS Secrets Manager (never stored in Git). |

---

## 7. 45-Second Full Script (Read Twice Before 16:00)

If the interviewer asks *"Can you explain how your whole demo works?"*, just say this:

> "Sure. I built a small 6-container Docker stack to show how a Zero-Trust system works end to end.
>
> First, requests enter through a hardened NGINX proxy on port 8080 and go to my Policy API.
>
> The Policy API checks the token and the team name. If either one is wrong, it blocks the request right away with HTTP 403 so it never reaches our private network.
>
> If it is valid, the API creates a SHA-256 hash and puts the job into a private Redis queue that has no internet access. Then a separate Transfer Worker picks up the job and finishes it.
>
> Both services send live metrics to Prometheus every 5 seconds, and Grafana shows the charts on port 3000.
>
> All containers run as non-root with read-only filesystems and safe shutdown, and I also included real Kubernetes, ArgoCD, Terraform, and CI files to show how I run this same pattern in production."
