-- Adiciona flag sem_conexao_fiscal na tabela clientes
-- Quando true, bloqueia envio de fechamentos contabeis e avisos/lembretes de emissao de notas fiscais
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS sem_conexao_fiscal boolean NOT NULL DEFAULT false;
