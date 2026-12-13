# App Review demo accounts

Two logins for App Store reviewers, both in a demo company called **Noni Demo**, with posts in every state, chats and notifications.

| Side | Email | Password |
| --- | --- | --- |
| Company admin | `review-admin@usenoni.app` | the `admin_password` you pass in |
| Creator | `review-creator@usenoni.app` | the `creator_password` you pass in |

No password is stored in these files. Put the same two passwords in App Store Connect under App Review Information.

## Run it (after you approve)

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v admin_password='choose-one' -v creator_password='choose-another' \
  -f scripts/app-review-demo/seed.sql
```

Supabase SQL editor: paste `seed.sql`, replace `:'admin_password'` and `:'creator_password'` (near the top) with quoted passwords, run.

You can run it again. Rows that already exist are left alone. Only the two passwords are reset, so a rerun also changes passwords. Dates are set from the day you run it (today's post, yesterday's approval, views from four days ago). Run it close to submitting the build. To start fresh, run `clear.sql` and then `seed.sql`.

## Upload these files first

Submissions point at files in the private **`videos`** bucket. Upload these before review, or the posts show no picture:

| Path in bucket `videos` | What |
| --- | --- |
| `a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-video.mp4` | Any vertical (9:16) H.264 MP4, about 20 seconds. Used by the submitted post and the posted post. |
| `a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-1.jpg` | Vertical image, 1080x1920. Slide 1 of the approved slideshow. |
| `a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-2.jpg` | Slide 2. |
| `a99e0000-0000-4000-8000-000000000001/app-review-demo/demo-slide-3.jpg` | Slide 3. |

In the dashboard: Storage, `videos`, create folder `a99e0000-0000-4000-8000-000000000001`, inside it `app-review-demo`, upload the four files with exactly these names. The first folder must be the company id: the bucket only lets people read files under their own company's folder.

## What it makes

- **Noni Demo** company, open campaign "Study creators", 5 library briefs (Talking Head, Long Text, Slideshow, Greenscreen; Guided and Outline), one campaign week with 5 posts for the creator: 2 to make, 1 waiting for review, 1 approved slideshow, 1 posted with views on TikTok and Instagram.
- The admin: company admin with full permissions, setup done. Not in `all_company_managers`.
- The creator: profile, legal details, approved accounts, signed agreement, every setup step done. Paid nothing: the creator is in `company_unpaid_creators`, so no money moves and the budget never blocks a submit. Wallet has `payout_ready = false`.
- Main campaign chat, Announcements and a private chat between the two, plus the creator's team thread, and a few notifications on each side.
- **Noni Demo Cafe**, a second open campaign so the creator's Market has something to apply to. It is `settings.demo = true`, like the demo companies from migration 189, so it accepts an application by itself.

Noni Demo itself is not `settings.demo`. A demo company accepts every application and approves every account by itself, and its open listing is shown to every creator, so a real creator who applied would be pulled into it.

## Good to know

- Both campaigns are open, so real creators see them in Market too. After review, pause them:
  ```sql
  update marketplace_listings set status = 'paused'
  where id in ('a99e0000-0000-4000-8000-000000001001', 'a99e0000-0000-4000-8000-000000001002');
  ```
- Each reviewer sees the Noni Terms sheet once on first sign in and taps to agree. That is on purpose (Guideline 1.2).
- Nothing gets posted to TikTok or Instagram: the creator has no connected accounts, posts have no `provider_post_id`, and the approved post has no publish time.
- Triggers are off while seeding (`session_replication_role = replica`), as in `scripts/mock-inkbound/seed.sql`, so no emails or pushes go out. The script adds by hand what the insert triggers would have made: post types, the main and Announcements chats, the signed agreement record.

## Remove it

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/app-review-demo/clear.sql
```

It deletes the two logins, both companies and every row tied to them, including anything the reviewers did in the app. Then delete the `a99e0000-0000-4000-8000-000000000001` folder from the `videos` bucket in the dashboard.

## Linked TikTok and Instagram

The seed does not link social accounts. The demo creator is linked to the @noni.demo TikTok and Instagram (a professional account) through Upload-Post profile `c_a99e00000000a99e0000`, made with social-connect's connect_url while signed in as the creator. Approving a post as the demo manager publishes it there. clear.sql does not unlink them: disconnect in the app as the creator first, or delete the profile at Upload-Post.
