-- Adiciona lista de contatos dedicados a fechamentos contabeis nas Contabilidades e Clientes
ALTER TABLE public.contabilidades
  ADD COLUMN IF NOT EXISTS contatos_fechamento jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS fechamento_usar_contabilidade boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS fechamento_usar_proprios boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS contatos_fechamento jsonb DEFAULT '[]'::jsonb;
