DROP POLICY "Company administrators view their invitations" ON public.company_invitations;
REVOKE ALL ON public.company_invitations FROM authenticated, anon;