-- "New post to review" goes out once for each take a creator sends. The push
-- follows the finished render, and a manager's own edit renders the post
-- again, so every Save told the other managers about a new post (owner,
-- 2026-12-15). The render now claims this column before it pushes.
alter table public.submissions
  add column if not exists review_notified_at timestamptz;

comment on column public.submissions.review_notified_at is
  'When managers were pushed about this take. Set once; a later render of the same take never pushes again.';

-- Everything already rendered has had its push.
update public.submissions
set review_notified_at = coalesce(created_at, now())
where review_notified_at is null
  and render_status = 'ready';
