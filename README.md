# Al-Jeelan Automobiles

A website for a Cuttack business that buys scrap vehicles, scrap machinery and second-hand vehicles. Customers can request a quote, reach the team by phone or WhatsApp, and request or track an inspection or callback. The admin panel manages enquiries and bookings, edits public website content, uploads website photos, and updates social links.

## Preview locally

Start a local server from this folder.

```sh
python3 -m http.server 8000 --directory site
```

Open [the home page](http://localhost:8000/) or [the admin panel](http://localhost:8000/admin/). The site has no frontend build step. The WhatsApp enquiry flow works before Supabase is configured.

## Enable website enquiries and admin sign-in

1. Create a [Supabase project](https://supabase.com/dashboard). In its SQL Editor, run the full contents of `supabase/setup.sql`, followed by `supabase/migrations/002_content_and_bookings.sql`. They install the database tables, access policies, and website photo storage. For an existing site that already has the initial setup, run only the new migration before publishing the frontend update.
2. In **Authentication → Users**, create the first administrator with a strong password and enable **Auto Confirm User**. Copy the user's UUID. Disable public sign-ups in **Authentication → Configuration**. [Supabase Auth settings](https://supabase.com/docs/guides/auth/general-configuration)
3. Run the following in the SQL Editor after replacing `<AUTH_USER_UUID>` with that user's UUID.

   ```sql
   insert into public.admin_accounts (user_id)
   values ('<AUTH_USER_UUID>')
   on conflict (user_id) do nothing;
   ```

4. In the project's **Connect** dialog, copy its Project URL and **publishable** key. Put them in `supabaseUrl` and `supabasePublishableKey` in `site/assets/config.js`. Use the publishable key in the site and keep the service-role key, secret key and admin password private. [Supabase API key documentation](https://supabase.com/docs/guides/getting-started/api-keys)
5. Open `/admin/` on the deployed site (including the repository name in the URL for a GitHub Pages project). Sign in using the account from step 2. In your staging environment, submit a test enquiry through the home page, then check that it appears in the admin panel. Add a note and change its status to confirm both changes save.

WhatsApp enquiries and chat handoffs go to the business's WhatsApp inbox. Website form submissions go to the admin dashboard once Supabase is configured.

Set the business's actual Instagram and Facebook profile URLs in the admin panel or enter HTTPS profile URLs as defaults in `site/assets/config.js`. Leave the fields blank until the business shares the URLs. To remove a profile link entirely, clear it in both places.

## Manage content and bookings

- Open **Website content** in the admin panel. Choose a section, edit the copy or photo, and select **Publish changes**. Visitors see the saved copy on their next page load. Resetting a section restores the copy and photos bundled with the website. Search and sharing previews that read raw HTML use the bundled metadata.
- The photo uploader accepts JPG, PNG and WebP files up to 4 MiB. Use it for public business photos. The first deployment includes illustrative photos that the admin can replace.
- Visitors can request an inspection or callback and choose a preferred date and time window in India time. The admin can confirm, reschedule, complete or cancel the request, keep notes and open a WhatsApp draft. The booking reference and original mobile number show appointment status without disclosing private notes or contact details.
- **Website settings** stores the announcement and social profile links. The site's phone and email are fixed to the approved contact details.

## Repository and static hosting

The only directory to publish is `site/`. Keep the full project, including `supabase/` and `.github/`, in the source repository.

For an eligible GitHub Pages showcase, push this directory to an authorized GitHub repository with `main` as the default branch. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. In **Actions → Deploy website to GitHub Pages**, select **Run workflow** for the first deployment. The workflow also runs on pushes to `main`. GitHub shows the published URL under **Settings → Pages**. [GitHub deployment guide](https://docs.github.com/en/get-started/start-your-journey/deploying-your-website-automatically)

GitHub Pages is intended for showcases and restricts using it to run an online business or handle sensitive transactions such as sending passwords. Review those limits before deploying the customer enquiry form and admin sign-in. The source can stay on GitHub while a commercial host serves the live website. Cloudflare Pages, for example, can deploy from the repository with `site` as the build output directory and a blank build command. [GitHub Pages usage limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)

## Image credits

The site uses original, illustrative vehicle photography generated with Codex ImageGen. The homepage hero at `site/assets/hero-old-car-photo.jpg` is a real photo of an old teal Premier Padmini by rishi (@beingabstrac) on Unsplash (https://unsplash.com/photos/teal-sedan-parked-near-house-JTtuj4HIOvc), free to use under the Unsplash License. The earlier hero at `site/assets/hero.jpg`, a dark emerald compact SUV, is kept but no longer used. The three service images were prompted together as an editorial series featuring a silver second-hand hatchback, a burgundy accident-damaged car and a yellow excavator. The images illustrate the buying categories.
