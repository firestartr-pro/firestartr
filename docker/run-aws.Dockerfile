FROM ghcr.io/opentofu/opentofu:1.13-minimal AS terraform

FROM node:24-bookworm-slim

ENV KUBECTL_VERSION=1.30.14
# To see AWS cli available versions: https://raw.githubusercontent.com/aws/aws-cli/v2/CHANGELOG.rst
ENV AWS_CLI_VERSION=2.33.18

COPY --from=terraform /usr/local/bin/tofu /usr/local/bin/tofu

# Install deb dependencies, AWS CLI and kubectl
RUN apt-get update && apt-get install -y \
      apt-transport-https \
      ca-certificates \
      curl \
      gnupg \
      groff \
      unzip \
      less \
      git \
      grep \
    && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m)-${AWS_CLI_VERSION}.zip" -o "awscliv2.zip" \
    && unzip awscliv2.zip \
    && ./aws/install \
    && rm -rf aws awscliv2.zip \
    && aws --version \
    && mkdir -p /etc/apt/keyrings \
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
