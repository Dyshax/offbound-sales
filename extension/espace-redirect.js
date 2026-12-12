const url = new URL("panel.html", location.href);
url.hash = location.hash || "videos";
location.replace(url);
