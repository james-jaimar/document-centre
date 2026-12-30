# Company self-service
- Verify real confirmed users with getUser and manage company roles only through service-only atomic RPCs; company administration must never grant shop roles or credit.
- Hash one-use invitation tokens, match acceptance to the verified email, and keep email failures visible; this prevents unintended company access.
