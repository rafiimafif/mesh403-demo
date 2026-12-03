FROM nginx:1.27.4-alpine

RUN apk upgrade --no-cache

COPY deck/nginx.conf /etc/nginx/nginx.conf
COPY deck/index.html /usr/share/nginx/html/index.html
COPY deck/styles.css /usr/share/nginx/html/styles.css
COPY deck/app.js /usr/share/nginx/html/app.js

COPY k8s/networkpolicy-zero-trust.yaml /usr/share/nginx/html/blueprints/networkpolicy-zero-trust.yaml
COPY k8s/deployment-governance.yaml /usr/share/nginx/html/blueprints/deployment-governance.yaml
COPY gitops/argocd-application.yaml /usr/share/nginx/html/blueprints/argocd-application.yaml
COPY terraform/main.tf /usr/share/nginx/html/blueprints/main.tf
COPY ci/github-actions-ssdlc.yml /usr/share/nginx/html/blueprints/github-actions-ssdlc.yml

RUN chown -R 101:101 /usr/share/nginx/html /etc/nginx/nginx.conf

USER 101
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
