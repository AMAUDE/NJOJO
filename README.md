# Portail des Lotissements – Côte d'Ivoire

WebSIG de visualisation des lotissements et parcelles (fond OSM, couches régions, sous-préfectures, parcelles).

## Héberger sur GitHub (GitHub Pages)

### 1. Créer le dépôt sur GitHub

1. Va sur [github.com](https://github.com) et connecte-toi.
2. Clique sur **« + »** → **« New repository »**.
3. Donne un nom au dépôt (ex. `cadastre` ou `lotissements-civ`).
4. Choisis **Public**, ne coche pas « Add a README ».
5. Clique sur **« Create repository »**.

### 2. Pousser le projet depuis ton PC

Ouvre un terminal (PowerShell ou CMD) dans le dossier du projet puis exécute :

```bash
cd "C:\Users\sitc\Desktop\JOSEPH NAGONE\cursor\CADASTRE"

git init
git add .
git commit -m "Initial commit - Portail lotissements Côte d'Ivoire"

git branch -M main
git remote add origin https://github.com/TON-USERNAME/TON-REPO.git
git push -u origin main
```

Remplace **TON-USERNAME** par ton identifiant GitHub et **TON-REPO** par le nom du dépôt créé.

### 3. Activer GitHub Pages

1. Dans le dépôt GitHub, va dans **Settings** → **Pages** (menu de gauche).
2. Sous **« Source »**, choisis **« Deploy from a branch »**.
3. **Branch** : `main` (ou `master`) — **Folder** : `/ (root)`.
4. Clique sur **Save**.

Quelques minutes plus tard, le site sera en ligne à :

**https://ton-username.github.io/ton-repo/**

(Remplace par ton username et le nom du repo.)

---

*Projet statique (HTML/CSS/JS + Leaflet). Aucune build nécessaire.*
