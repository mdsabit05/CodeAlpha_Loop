(() => {
  const $app = document.getElementById("app");
  const $modal = document.getElementById("modal");
  const $toast = document.getElementById("toast");

  let token = localStorage.getItem("loop_token");
  let me = null;
  let feedTab = "all";

  // ---------- utils ----------
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );

  async function api(path, method = "GET", body) {
    const res = await fetch("/api" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token) {
      logout();
    }
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => $toast.classList.remove("show"), 2600);
  }

  function ago(iso) {
    const s = Math.max(1, (Date.now() - new Date(iso)) / 1000);
    if (s < 60) return Math.floor(s) + "s";
    if (s < 3600) return Math.floor(s / 60) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    if (s < 604800) return Math.floor(s / 86400) + "d";
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  }

  const initials = (n) =>
    (n || "?")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  const avatar = (u, cls = "") =>
    u.avatar_url
      ? `<div class="avatar has-img ${cls}" style="--h:${u.avatar_hue}" aria-hidden="true"><img src="${esc(u.avatar_url)}" alt=""></div>`
      : `<div class="avatar ${cls}" style="--h:${u.avatar_hue}" aria-hidden="true">${esc(initials(u.display_name))}</div>`;
  const bannerHTML = (u, cls = "") =>
    `<div class="banner ${cls} ${u.banner_url ? "has-img" : ""}" style="--h:${u.avatar_hue}${u.banner_url ? `;background-image:url('${esc(u.banner_url)}')` : ""}"></div>`;

  const ICON = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>',
    search:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
    heart:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s-8-5.5-8-11.2A4.8 4.8 0 0 1 12 7a4.8 4.8 0 0 1 8 2.8C20 15.5 12 21 12 21z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.5A8 8 0 1 1 21 12z"/></svg>',
    image:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  };

  // ---------- auth ----------
  function logout() {
    token = null;
    me = null;
    localStorage.removeItem("loop_token");
    location.hash = "";
    renderAuth("login");
  }

  function renderAuth(mode) {
    const reg = mode === "register";
    $app.innerHTML = `
      <div class="auth">
        <section class="auth-hero">
          <div class="logo"><i></i><span>Loop</span></div>
          <div>
            <h1>Say it in <em>280</em> characters.</h1>
            <p>Post a thought, follow people you like, and keep the conversation going in the comments.</p>
          </div>
          <div class="rings" aria-hidden="true"></div>
        </section>
        <section class="auth-form">
          <div class="auth-card">
            <h2>${reg ? "Create your account" : "Welcome back"}</h2>
            <p class="muted" style="margin:0 0 22px">${reg ? "It takes about ten seconds." : "Log in to see your feed."}</p>
            <form id="auth-form" novalidate>
              ${
                reg
                  ? `
              <div class="field"><label for="f-name">Display name</label><input class="input" id="f-name" name="display_name" maxlength="50" autocomplete="name" placeholder="Ada Lovelace"></div>
              <div class="field"><label for="f-email">Email</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" placeholder="ada@example.com"></div>`
                  : ""
              }
              <div class="field"><label for="f-user">${reg ? "Username" : "Username or email"}</label><input class="input" id="f-user" name="username" autocomplete="username" ${reg ? 'maxlength="20" placeholder="ada_l"' : ""}></div>
              <div class="field"><label for="f-pass">Password</label><input class="input" id="f-pass" name="password" type="password" autocomplete="${reg ? "new-password" : "current-password"}" placeholder="${reg ? "At least 6 characters" : ""}"></div>
              <p class="error" id="auth-error" role="alert"></p>
              <button class="btn primary block" type="submit">${reg ? "Sign up" : "Log in"}</button>
            </form>
            <p class="switch">${reg ? "Already on Loop?" : "New here?"} <button type="button" id="switch-mode">${reg ? "Log in" : "Create an account"}</button></p>
          </div>
        </section>
      </div>`;
    document.getElementById("switch-mode").onclick = () =>
      renderAuth(reg ? "login" : "register");
    document.getElementById("auth-form").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector("button[type=submit]");
      const err = document.getElementById("auth-error");
      err.textContent = "";
      btn.disabled = true;
      try {
        const data = await api(
          reg ? "/auth/register" : "/auth/login",
          "POST",
          Object.fromEntries(new FormData(e.target)),
        );
        token = data.token;
        me = data.user;
        localStorage.setItem("loop_token", token);
        location.hash = "#/";
        route();
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false;
      }
    };
  }

  // ---------- shell ----------
  function shell(active, title, inner, opts = {}) {
    const link = (href, key, icon, label) =>
      `<a class="nav-link" href="${href}" ${active === key ? 'aria-current="page"' : ""}>${ICON[icon]}<span>${label}</span></a>`;
    $app.innerHTML = `
      <div class="shell">
        <nav class="rail" aria-label="Main">
          <a class="logo" href="#/" aria-label="Loop home"><i></i><span>Loop</span></a>
          ${link("#/", "home", "home", "Home")}
          ${link("#/search", "search", "search", "Explore")}
          ${link("#/u/" + me.username, "me", "user", "Profile")}
          <button type="button" class="btn primary new-post" data-action="new-post">${ICON.plus}<span>New post</span></button>
          <div class="rail-foot">
            <a class="me-chip" href="#/u/${esc(me.username)}">${avatar(me, "sm")}<div><b>${esc(me.display_name)}</b><small class="muted">@${esc(me.username)}</small></div></a>
          </div>
        </nav>
        <main class="main" id="main">
          <header class="page-head">${opts.back ? '<a class="icon-btn" href="#/" aria-label="Back">&larr;</a>' : ""}<h1>${esc(title)}</h1></header>
          ${inner}
        </main>
        <aside class="side" id="side"></aside>
      </div>`;
    loadSuggestions();
  }

  async function loadSuggestions() {
    const side = document.getElementById("side");
    if (!side) return;
    try {
      const [users, mine] = await Promise.all([
        api("/users/suggestions"),
        api("/users/" + me.username),
      ]);
      side.innerHTML = `
        <section class="panel me-card">
          ${bannerHTML(mine)}
          <a class="me-card-avatar" href="#/u/${esc(mine.username)}">${avatar(mine, "lg")}</a>
          <a class="me-card-name" href="#/u/${esc(mine.username)}"><b>${esc(mine.display_name)}</b><small class="muted">@${esc(mine.username)}</small></a>
          <div class="me-card-stats">
            <div><b>${mine.post_count}</b><span>Posts</span></div>
            <div><b>${mine.follower_count}</b><span>Followers</span></div>
            <div><b>${mine.following_count}</b><span>Following</span></div>
          </div>
        </section>
        <section class="panel"><h2>Who to follow</h2>${
          users.length
            ? users.map((u) => userRow(u, false)).join("")
            : '<p class="muted">You already follow everyone. Check back when more people join.</p>'
        }</section>
        <p class="side-foot muted">Loop &middot; posts up to 280 characters, photos welcome.</p>`;
    } catch {
      /* non-critical */
    }
  }

  function userRow(u, following) {
    const isMe = u.id === me.id;
    return `<div class="user-row">
      <a href="#/u/${esc(u.username)}">${avatar(u)}</a>
      <a class="who" href="#/u/${esc(u.username)}"><b>${esc(u.display_name)}</b><small class="muted">@${esc(u.username)}</small></a>
      ${isMe ? "" : `<button class="btn ${following ? "following" : "dark"}" data-action="follow" data-user="${esc(u.username)}">${following ? "Following" : "Follow"}</button>`}
    </div>`;
  }

  // ---------- posts ----------
  function postHTML(p, focus = false) {
    return `<article class="post ${focus ? "focus" : ""}" data-post="${p.id}">
      <a href="#/u/${esc(p.username)}">${avatar(p)}</a>
      <div class="post-body">
        <div class="post-meta">
          <a class="name" href="#/u/${esc(p.username)}">${esc(p.display_name)}</a>
          <span class="muted">@${esc(p.username)} · <a href="#/post/${p.id}"><time datetime="${p.created_at}">${ago(p.created_at)}</time></a></span>
        </div>
        ${p.content ? `<p class="post-text">${esc(p.content)}</p>` : ""}
        ${p.image_url ? `<button type="button" class="post-img" data-action="view-image" data-src="${esc(p.image_url)}" aria-label="View photo"><img src="${esc(p.image_url)}" alt="Photo posted by ${esc(p.display_name)}" loading="lazy"></button>` : ""}
        <div class="post-actions">
          <button class="act like" data-action="like" data-id="${p.id}" aria-pressed="${p.liked}" aria-label="Like">${ICON.heart}<span>${p.like_count}</span></button>
          <a class="act" href="#/post/${p.id}" aria-label="Comments">${ICON.chat}<span>${p.comment_count}</span></a>
          ${p.user_id === me.id ? `<button class="act del" data-action="delete-post" data-id="${p.id}" aria-label="Delete post">${ICON.trash}</button>` : ""}
        </div>
      </div>
    </article>`;
  }

  const emptyState = (h, t) =>
    `<div class="empty"><div class="empty-art" aria-hidden="true"></div><h3>${h}</h3><p>${t}</p></div>`;

  function composer() {
    return `<div class="composer">${avatar(me)}
      <form id="post-form">
        <label for="post-text" class="hidden">What is happening?</label>
        <textarea id="post-text" placeholder="What's on your mind?" maxlength="400" rows="2"></textarea>
        <div class="img-preview hidden" id="img-preview"><img alt="Selected photo preview"><button type="button" class="icon-btn" id="img-remove" aria-label="Remove photo">&times;</button></div>
        <div class="composer-foot">
          <label class="photo-btn" for="post-file" title="Add photo" tabindex="0">${ICON.image}<span>Photo</span></label>
          <input type="file" id="post-file" accept="image/jpeg,image/png,image/webp,image/gif" class="hidden">
          <span class="count" id="post-count">280</span><button class="btn primary" type="submit" id="post-btn" disabled>Post</button></div>
      </form></div>`;
  }

  // Downscale to max 1280px and re-encode as JPEG so uploads stay small.
  // With { w, h } the image is centre-cropped to exactly that size instead.
  function shrinkImage(file, crop) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d");
        if (crop) {
          c.width = crop.w;
          c.height = crop.h;
          const k = Math.max(crop.w / img.width, crop.h / img.height);
          const dw = img.width * k;
          const dh = img.height * k;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, (crop.w - dw) / 2, (crop.h - dh) / 2, dw, dh);
        } else {
          const k = Math.min(1, 1280 / Math.max(img.width, img.height));
          c.width = Math.round(img.width * k);
          c.height = Math.round(img.height * k);
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
        }
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () =>
        reject(new Error("That file is not an image we can read."));
      img.src = url;
    });
  }

  function bindComposer(onPosted) {
    const form = document.getElementById("post-form");
    const ta = document.getElementById("post-text");
    const count = document.getElementById("post-count");
    const btn = document.getElementById("post-btn");
    const file = document.getElementById("post-file");
    const prev = document.getElementById("img-preview");
    let image = null;
    const refresh = () => {
      const left = 280 - ta.value.length;
      count.textContent = left;
      count.classList.toggle("over", left < 0);
      btn.disabled = (!ta.value.trim() && !image) || left < 0;
    };
    ta.oninput = refresh;
    file.onchange = async () => {
      if (!file.files[0]) return;
      try {
        image = await shrinkImage(file.files[0]);
        prev.querySelector("img").src = image;
        prev.classList.remove("hidden");
      } catch (ex) {
        toast(ex.message);
        image = null;
      }
      file.value = "";
      refresh();
    };
    document.querySelector(".photo-btn").onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        file.click();
      }
    };
    document.getElementById("img-remove").onclick = () => {
      image = null;
      prev.classList.add("hidden");
      refresh();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        onPosted(await api("/posts", "POST", { content: ta.value, image }));
        ta.value = "";
        image = null;
        prev.classList.add("hidden");
        refresh();
      } catch (ex) {
        toast(ex.message);
        refresh();
      }
    };
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  }

  // ---------- views ----------
  async function viewFeed() {
    shell(
      "home",
      "Home",
      `<section class="hello">
        <h2>${greeting()}, <span>${esc(me.display_name.split(" ")[0])}</span></h2>
        <p class="muted">Here's what people are posting right now.</p>
      </section>
      ${composer()}
      <div class="tabs" role="tablist">
        <button class="tab" role="tab" data-tab="all" aria-selected="${feedTab === "all"}">Everyone</button>
        <button class="tab" role="tab" data-tab="following" aria-selected="${feedTab === "following"}">Following</button>
      </div><div id="posts" class="feed"></div>`,
    );
    const box = document.getElementById("posts");
    const load = async () => {
      const posts = await api("/posts?feed=" + feedTab);
      box.innerHTML = posts.length
        ? posts.map((p) => postHTML(p)).join("")
        : emptyState(
            feedTab === "following" ? "Your feed is quiet" : "No posts yet",
            feedTab === "following"
              ? "Follow a few people and their posts will land here."
              : "Be the first to post something.",
          );
    };
    bindComposer((p) => {
      if (!box.querySelector(".empty"))
        box.insertAdjacentHTML("afterbegin", postHTML(p));
      else load();
    });
    document.querySelectorAll(".tab").forEach(
      (t) =>
        (t.onclick = () => {
          feedTab = t.dataset.tab;
          document
            .querySelectorAll(".tab")
            .forEach((x) => x.setAttribute("aria-selected", x === t));
          load();
        }),
    );
    await load();
  }

  async function viewProfile(username) {
    shell(
      me.username === username ? "me" : "",
      "@" + username,
      '<div id="profile"></div>',
      { back: me.username !== username || true },
    );
    const box = document.getElementById("profile");
    try {
      const [u, posts] = await Promise.all([
        api("/users/" + username),
        api(`/users/${username}/posts`),
      ]);
      const own = u.id === me.id;
      box.innerHTML = `
        ${bannerHTML(u)}
        <section class="profile-top">
          <div class="profile-row">${avatar(u, "lg")}
            ${
              own
                ? '<div style="display:flex;gap:8px"><button class="btn" data-action="edit-profile">Edit profile</button><button class="btn" data-action="logout">Log out</button></div>'
                : `<button class="btn ${u.following ? "following" : "dark"}" id="follow-btn" data-action="follow" data-user="${esc(u.username)}">${u.following ? "Following" : "Follow"}</button>`
            }
          </div>
          <h2>${esc(u.display_name)}</h2>
          <div class="muted">@${esc(u.username)} · Joined ${new Date(u.created_at).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</div>
          ${u.bio ? `<p>${esc(u.bio)}</p>` : own ? '<p class="muted">Add a short bio so people know who you are.</p>' : ""}
          <div class="stats">
            <span><b>${u.post_count}</b> posts</span>
            <button data-action="list" data-kind="following" data-user="${esc(u.username)}"><b>${u.following_count}</b> following</button>
            <button data-action="list" data-kind="followers" data-user="${esc(u.username)}"><b id="follower-count">${u.follower_count}</b> followers</button>
          </div>
        </section>
        <div id="posts" class="feed">${posts.length ? posts.map((p) => postHTML(p)).join("") : emptyState("No posts yet", own ? "Your first post will show up here." : `@${esc(u.username)} hasn't posted yet.`)}</div>`;
      box.dataset.profile = JSON.stringify(u);
    } catch (ex) {
      box.innerHTML = emptyState("Profile not found", esc(ex.message));
    }
  }

  async function viewPost(id) {
    shell("", "Post", '<div id="thread"></div>', { back: true });
    const box = document.getElementById("thread");
    try {
      const [p, comments] = await Promise.all([
        api("/posts/" + id),
        api(`/posts/${id}/comments`),
      ]);
      box.innerHTML = `${postHTML(p, true)}
        <div class="comment-form"><span class="muted reply-to">Replying to <b>@${esc(p.username)}</b></span>${avatar(me, "sm")}
          <form id="comment-form"><label class="hidden" for="comment-text">Your reply</label>
            <input class="input" id="comment-text" maxlength="280" placeholder="Post your reply" autocomplete="off">
            <button class="btn primary" type="submit">Reply</button></form></div>
        <h3 class="replies-head">Replies</h3>
        <div id="comments" class="thread">${comments.map(commentHTML).join("") || emptyState("No replies yet", "Start the conversation.")}</div>`;
      document.getElementById("comment-form").onsubmit = async (e) => {
        e.preventDefault();
        const input = document.getElementById("comment-text");
        if (!input.value.trim()) return;
        try {
          const c = await api(`/posts/${id}/comments`, "POST", {
            content: input.value,
          });
          const list = document.getElementById("comments");
          if (list.querySelector(".empty")) list.innerHTML = "";
          list.insertAdjacentHTML("beforeend", commentHTML(c));
          input.value = "";
          const n = box.querySelector('.act[href^="#/post"] span');
          n.textContent = +n.textContent + 1;
        } catch (ex) {
          toast(ex.message);
        }
      };
    } catch (ex) {
      box.innerHTML = emptyState("Post unavailable", esc(ex.message));
    }
  }

  function commentHTML(c) {
    return `<div class="comment" data-comment="${c.id}">
      <a href="#/u/${esc(c.username)}">${avatar(c, "sm")}</a>
      <div class="bubble">
        <div class="bubble-meta"><a class="name" href="#/u/${esc(c.username)}">${esc(c.display_name)}</a>
          <span class="muted">@${esc(c.username)} · ${ago(c.created_at)}</span>
          ${c.user_id === me.id ? `<button class="act del" data-action="delete-comment" data-id="${c.id}" aria-label="Delete reply">${ICON.trash}</button>` : ""}</div>
        <p>${esc(c.content)}</p>
      </div></div>`;
  }

  async function viewSearch() {
    shell(
      "search",
      "Explore",
      `<div class="list" style="padding-top:16px">
      <label class="hidden" for="q">Search people</label>
      <input class="input" id="q" type="search" placeholder="Search people by name or username" autocomplete="off"></div>
      <div class="list" id="results"><p class="muted">Type a name to find people.</p></div>`,
    );
    const q = document.getElementById("q");
    const out = document.getElementById("results");
    let timer;
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!q.value.trim()) {
          out.innerHTML = '<p class="muted">Type a name to find people.</p>';
          return;
        }
        const users = await api(
          "/users/search?q=" + encodeURIComponent(q.value),
        ).catch(() => []);
        out.innerHTML = users.length
          ? users.map((u) => userRow(u, u.following)).join("")
          : `<p class="muted">No one matches "${esc(q.value)}".</p>`;
      }, 250);
    };
    q.focus();
  }

  // ---------- modal ----------
  function openModal(title, html) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = html;
    if (!$modal.open) $modal.showModal();
  }
  document.getElementById("modal-close").onclick = () => $modal.close();
  $modal.addEventListener("click", (e) => {
    if (e.target === $modal) $modal.close();
  });

  // Styled replacement for window.confirm(); resolves true when the user confirms.
  function confirmBox(title, text, okLabel = "Delete") {
    const d = document.getElementById("confirm");
    document.getElementById("confirm-title").textContent = title;
    document.getElementById("confirm-text").textContent = text;
    const ok = document.getElementById("confirm-ok");
    const cancel = document.getElementById("confirm-cancel");
    ok.textContent = okLabel;
    return new Promise((resolve) => {
      const done = (v) => {
        d.close();
        resolve(v);
      };
      ok.onclick = () => done(true);
      cancel.onclick = () => done(false);
      d.oncancel = (e) => {
        e.preventDefault();
        done(false);
      };
      d.onclick = (e) => {
        if (e.target === d) done(false);
      };
      d.showModal();
      cancel.focus();
    });
  }

  function editProfileModal(u) {
    const st = { avatar: null, banner: null, rmAvatar: false, rmBanner: false };
    openModal(
      "Edit profile",
      `<form id="edit-form">
      <div class="edit-media" id="edit-media"></div>
      <input type="file" id="e-avatar" class="hidden" accept="image/jpeg,image/png,image/webp,image/gif">
      <input type="file" id="e-banner" class="hidden" accept="image/jpeg,image/png,image/webp,image/gif">
      <div class="field"><label for="e-name">Display name</label><input class="input" id="e-name" name="display_name" maxlength="50" value="${esc(u.display_name)}"></div>
      <div class="field"><label for="e-bio">Bio</label><textarea class="input" id="e-bio" name="bio" maxlength="160">${esc(u.bio)}</textarea></div>
      <p class="error" id="edit-error" role="alert"></p>
      <button class="btn primary block" type="submit">Save changes</button></form>`,
    );
    const media = document.getElementById("edit-media");
    const paint = () => {
      const view = {
        ...u,
        avatar_url: st.avatar || (st.rmAvatar ? null : u.avatar_url),
        banner_url: st.banner || (st.rmBanner ? null : u.banner_url),
      };
      media.innerHTML = `${bannerHTML(view, "edit-banner")}
        <div class="edit-banner-actions">
          <label class="chip" for="e-banner" tabindex="0">${ICON.image}<span>Change banner</span></label>
          ${view.banner_url ? '<button type="button" class="chip" data-rm="banner">Remove</button>' : ""}
        </div>
        <div class="edit-avatar">${avatar(view, "lg")}
          <label class="avatar-edit" for="e-avatar" tabindex="0" title="Change profile photo" aria-label="Change profile photo">${ICON.image}</label>
        </div>
        ${view.avatar_url ? '<button type="button" class="chip avatar-rm" data-rm="avatar">Remove photo</button>' : ""}`;
    };
    paint();
    media.onclick = (e) => {
      const rm = e.target.closest("[data-rm]");
      if (!rm) return;
      if (rm.dataset.rm === "avatar") { st.avatar = null; st.rmAvatar = true; }
      else { st.banner = null; st.rmBanner = true; }
      paint();
    };
    media.onkeydown = (e) => {
      const lab = e.target.closest("label[for]");
      if (lab && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        document.getElementById(lab.getAttribute("for")).click();
      }
    };
    const pick = (id, key, rmKey, crop) => {
      document.getElementById(id).onchange = async (e) => {
        const file = e.target.files[0];
        e.target.value = "";
        if (!file) return;
        try {
          st[key] = await shrinkImage(file, crop);
          st[rmKey] = false;
          paint();
        } catch (ex) {
          document.getElementById("edit-error").textContent = ex.message;
        }
      };
    };
    pick("e-avatar", "avatar", "rmAvatar", { w: 400, h: 400 });
    pick("e-banner", "banner", "rmBanner", { w: 1500, h: 400 });

    document.getElementById("edit-form").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        const body = {
          ...Object.fromEntries(new FormData(e.target)),
          avatar: st.avatar,
          banner: st.banner,
          remove_avatar: st.rmAvatar,
          remove_banner: st.rmBanner,
        };
        me = { ...me, ...(await api("/me", "PUT", body)) };
        $modal.close();
        toast("Profile updated");
        route();
      } catch (ex) {
        document.getElementById("edit-error").textContent = ex.message;
        btn.disabled = false;
      }
    };
  }

  // ---------- actions (event delegation) ----------
  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const { action, id, user, kind } = el.dataset;
    try {
      if (action === "like") {
        const r = await api(`/posts/${id}/like`, "POST");
        document.querySelectorAll(`.act.like[data-id="${id}"]`).forEach((b) => {
          b.setAttribute("aria-pressed", r.liked);
          b.querySelector("span").textContent = r.like_count;
          b.classList.remove("pop");
          void b.offsetWidth;
          if (r.liked) b.classList.add("pop");
        });
      } else if (action === "follow") {
        const r = await api(`/users/${user}/follow`, "POST");
        document
          .querySelectorAll(`[data-action="follow"][data-user="${user}"]`)
          .forEach((b) => {
            b.textContent = r.following ? "Following" : "Follow";
            b.classList.toggle("following", r.following);
            b.classList.toggle("dark", !r.following);
          });
        const fc = document.getElementById("follower-count");
        if (fc && el.id === "follow-btn") fc.textContent = r.follower_count;
      } else if (action === "delete-post") {
        const ok = await confirmBox(
          "Delete this post?",
          "This also removes its photo, comments and likes. You can't undo it.",
        );
        if (!ok) return;
        await api("/posts/" + id, "DELETE");
        if (location.hash.startsWith("#/post/")) location.hash = "#/";
        else {
          el.closest(".post").remove();
          toast("Post deleted");
        }
      } else if (action === "delete-comment") {
        await api("/comments/" + id, "DELETE");
        el.closest(".comment").remove();
        const n = document.querySelector('.act[href^="#/post"] span');
        if (n) n.textContent = Math.max(0, +n.textContent - 1);
      } else if (action === "edit-profile") {
        editProfileModal(
          JSON.parse(document.getElementById("profile").dataset.profile),
        );
      } else if (action === "new-post") {
        if (location.hash !== "#/" && location.hash !== "") {
          location.hash = "#/";
          await new Promise((r) => setTimeout(r, 120));
        }
        const ta = document.getElementById("post-text");
        if (ta) {
          ta.scrollIntoView({ block: "center", behavior: "smooth" });
          ta.focus();
        }
      } else if (action === "view-image") {
        openModal(
          "Photo",
          `<img class="full-img" src="${esc(el.dataset.src)}" alt="Full-size photo">`,
        );
      } else if (action === "logout") {
        logout();
      } else if (action === "list") {
        const users = await api(`/users/${user}/${kind}`);
        openModal(
          kind === "followers" ? "Followers" : "Following",
          users.length
            ? users.map((u) => userRow(u, u.following)).join("")
            : `<p class="muted">No ${kind} yet.</p>`,
        );
      }
    } catch (ex) {
      toast(ex.message);
    }
  });

  // close the modal when navigating from a user in it
  $modal.addEventListener("click", (e) => {
    if (e.target.closest("a")) $modal.close();
  });

  // ---------- router ----------
  async function route() {
    if (!token) return renderAuth("login");
    if (!me) {
      try {
        me = await api("/me");
      } catch {
        return renderAuth("login");
      }
    }
    const h = location.hash.replace(/^#/, "") || "/";
    let m;
    if ((m = h.match(/^\/u\/([\w]+)$/))) viewProfile(m[1].toLowerCase());
    else if ((m = h.match(/^\/post\/(\d+)$/))) viewPost(m[1]);
    else if (h === "/search") viewSearch();
    else viewFeed();
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  route();
})();
