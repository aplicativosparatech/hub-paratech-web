-- Adiciona colunas para Link de Checkout oficial da InfinitePay nas faturas
ALTER TABLE public.faturas
  ADD COLUMN IF NOT EXISTS payment_url text,
  ADD COLUMN IF NOT EXISTS infinitepay_slug text,
  ADD COLUMN IF NOT EXISTS infinitepay_transaction_nsu text;
