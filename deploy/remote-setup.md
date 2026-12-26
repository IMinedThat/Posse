# Run Posse on another computer

The server keeps the bots, chats, files, accounts and schedules. A browser on your Mac opens that workspace. Local chats stay on the Mac. Giving a bot a computer for screen work is a separate choice.

## Connect to an existing host

1. Join the private network. In Posse choose **Another computer or server** and enter the server’s HTTPS address, including its port. Use a dedicated hostname for each workspace. The address should have no path, password, code or fragment.
2. Check the name and port, then open the browser. Check the final address again. Stop if it changes unexpectedly or the certificate is untrusted. Never paste a launcher link or a provider key.
3. In the server’s Posse source directory, run `./posse login` as the same Docker operator who started it. Use `sudo ./posse login` if installed with sudo. Enter the one-time owner code in the browser within five minutes. It gives that tab full owner access for 24 hours. An older host may label this field **Pairing code**. A code for one bot cannot open a workspace.
4. Finish setup there or resume the existing chat. Linux supports installed local models and configured API keys. Keys may incur charges. Mac sign-ins, Keychain and native desktop tools do not travel with you.

The Mac window can’t check the browser’s connection. **Back to this Mac** returns to local setup and leaves the server running. In the browser, open the account menu and choose **Sign out of this server** before switching. Use a separate browser profile on shared machines. Signing out doesn’t erase browser preferences or cancel accepted work.

If the connection drops, restore the VPN and let the tab reconnect or reload it. Check chat history before resending. If the code expires, a sign-in was cancelled or the session ends, run `./posse login` again. If you lose the tab or cannot sign out, run `./posse revoke` on the server to invalidate all browser owner sessions and the unused code. This leaves paired devices alone.

## Prepare a host

Use a dedicated Debian 13 systemd machine with an encrypted disk. The reference setup is ARM64 with 4 vCPUs, 5 GiB RAM and 22 GiB of disk. Allow extra space for chats, backups and builds. Physical x86-64 remains unverified.

- On a Mac mini, run a Debian VM that matches its CPU. Keep the Mac awake, the VM running and the VPN inside the guest. The native Mac app offers single-chat pairing only.
- An existing Linux VM, including an Oracle Cloud VM, needs a compatible guest, sufficient resources and outbound access for packages, images and model downloads. Check pricing yourself. Posse does not provision infrastructure. Oracle Cloud has not been tested.

Keep TCP 4319, 55444 and 8443 closed to public traffic in both host and cloud firewalls. Allow 8443 only from your trusted device over a private VPN. Use Docker Engine 28 or newer or a distribution with the localhost publishing fix. In a trusted source checkout on the host run the following. The installer changes system packages, installs Docker, downloads models and starts the server.

```sh
sudo ./posse install --install-deps
sudo ./posse doctor
```

## Private HTTPS

Use Node 22 on the host with the source dependencies installed (`npm ci` in a fresh checkout). Use an unprivileged account. Obtain a certificate chain and matching private key for your private DNS name from a CA your Mac trusts. Protect the key. Map the name to the server’s VPN address. Substitute your own values below.

```sh
PAI_BIND=100.80.20.10 PAI_HOST=posse.example.net \
PAI_CERT=/private/fullchain.pem PAI_KEY=/private/key.pem \
node deploy/owner-https.mjs
```

Keep this process running. Restart it after renewing certificates. It listens on the selected interface at port 8443 and forwards to the Linux controller on loopback port 4319. Use `https://posse.example.net:8443` in the Mac app. The separate phone proxy also uses 8443 by default and cannot share that address. Never enable public port forwarding.

If the page is unavailable, check VPN routing, private DNS, certificate validity, firewall rules, the gateway process and `sudo ./posse doctor`. A server with only the default loopback listener needs this HTTPS setup first. The desktop flow accepts HTTPS DNS names or IPv4 addresses with matching certificates. It does not create SSH tunnels.
