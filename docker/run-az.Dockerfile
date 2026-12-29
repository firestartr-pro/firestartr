FROM ghcr.io/opentofu/opentofu:1.12-minimal AS terraform

FROM node:24-bookworm-slim

ENV KUBECTL_VERSION=1.30.14
ENV AZ_VER=2.63.0

COPY --from=terraform /usr/local/bin/tofu /usr/local/bin/tofu

# Install deb dependencies and azure-cli + kubectl
RUN apt-get update && apt-get install -y \
      apt-transport-https \
      ca-certificates \
      curl \
      gnupg \
      lsb-release \
      git \
      grep \
    && mkdir -p /etc/apt/keyrings \
    # Install azure keyring
    && curl -sLS https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor | tee /etc/apt/keyrings/microsoft.gpg > /dev/null \
    # Add azure repository
    && AZ_DIST=$(lsb_release -cs) \
    && echo "Types: deb\nURIs: https://packages.microsoft.com/repos/azure-cli/\nSuites: ${AZ_DIST}\nComponents: main\nArchitectures: $(dpkg --print-architecture)\nSigned-by: /etc/apt/keyrings/microsoft.gpg" | tee /etc/apt/sources.list.d/azure-cli.sources \
    && apt-get update \
    # Install azure-cli
    && apt-get install -y azure-cli=${AZ_VER}-1~${AZ_DIST} \
    # Install kubectl from the official release, verified by checksum
    && KARCH="$(dpkg --print-architecture)" \
    && curl -fsSLO "https://dl.k8s.io/release/v${KUBECTL_VERSION}/bin/linux/${KARCH}/kubectl" \
    && curl -fsSLO "https://dl.k8s.io/release/v${KUBECTL_VERSION}/bin/linux/${KARCH}/kubectl.sha256" \
    && echo "$(cat kubectl.sha256)  kubectl" | sha256sum --check \
    && install -m 0755 kubectl /usr/local/bin/kubectl \
    && rm kubectl kubectl.sha256 \
    && kubectl version --client \
    # Clean up unneeded packages and caches
    && apt-get autoremove -y \
    && npm cache clean --force \
    && rm -rf /root/.cache \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* \
    # Alias terraform → tofu
    && ln -s /usr/local/bin/tofu /usr/local/bin/terraform
