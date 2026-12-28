CREATE TABLE public.class_assistant_chat (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  message text NOT NULL CHECK (char_length(message) <= 3000),
  file_name text CHECK (char_length(file_name) <= 255),
  reply jsonb NOT NULL CHECK (jsonb_typeof(reply) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, request_id)
);

CREATE INDEX class_assistant_chat_recent ON public.class_assistant_chat (organization_id, actor_id, created_at DESC);

ALTER TABLE public.class_assistant_chat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_assistant_chat FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.class_assistant_chat TO authenticated;
GRANT INSERT (organization_id, actor_id, request_id, message, file_name, reply) ON public.class_assistant_chat TO authenticated;

CREATE POLICY "Read own assistant chat" ON public.class_assistant_chat FOR SELECT TO authenticated
  USING (actor_id = (SELECT auth.uid()) AND public.is_org_admin(organization_id));

CREATE POLICY "Add to own assistant chat" ON public.class_assistant_chat FOR INSERT TO authenticated
  WITH CHECK (actor_id = (SELECT auth.uid()) AND public.is_org_admin(organization_id));

CREATE POLICY "Remove own assistant chat" ON public.class_assistant_chat FOR DELETE TO authenticated
  USING (actor_id = (SELECT auth.uid()) AND public.is_org_admin(organization_id));
