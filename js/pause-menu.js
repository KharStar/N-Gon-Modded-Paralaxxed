//graphical pause menu, opened by P or ESC during a run
//the modern look (see modern.css) shows this column, the classic look keeps the original tech grid from build.pauseGrid()
//"game map" opens that original grid, its "back to menu" button returns here
//build.pauseGrid() skips building the grid while this menu is open, see isGridShown()
const pauseMenu = {
    mode: "closed", //closed: the original grid, or nothing; menu: this column; details: the original grid, opened from this column
    view: "home", //home or settings, inside the column
    refreshTimer: null,
    exitArmed: false, //exit takes two clicks, the first arms it
    exitTimer: null,
    wasTypingAtKey: false,

    isModern() {
        return document.documentElement.classList.contains("modern-ui")
    },
    isGridShown() {
        return this.mode !== "menu"
    },
    isTextFieldFocused() {
        const el = document.activeElement
        return !!(el && el.matches("input:not([type='checkbox']):not([type='range']):not([type='button']), textarea"))
    },
    canUse() { //ESC only acts during a run, and never while another menu or a text box owns the key
        if (!m.alive || build.isExperimentSelection || simulation.isChoosing || simulation.onTitlePage) return false
        if (levelEditor.isActive) return false
        if (document.getElementById("level-pool").matches(":popover-open") || level.isTrainingMenuOpen()) return false
        return !this.wasTypingAtKey
    },

    //called by the P key (after its debounce) and by onEscape()
    toggle() {
        if (simulation.paused) return this.resume()
        this.pause()
    },
    pause() {
        simulation.paused = true
        if (typeof cameraSystem !== "undefined") cameraSystem.onPause()
        this.mode = this.isModern() ? "menu" : "closed"
        build.pauseGrid()
        document.body.style.cursor = "auto"
        mouseMove.unlock()
        if (this.mode === "menu") this.show()
    },
    resume() {
        build.unPauseGrid() //also closes this menu, see close()
        simulation.paused = false
        if (typeof cameraSystem !== "undefined") cameraSystem.onResume()
        document.body.style.cursor = "none"
        requestAnimationFrame(cycle) //restart time
        mouseMove.lock()
    },

    onArrow(event) {
        if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return
        if (document.getElementById("pause-menu").hidden || this.view !== "home" || !simulation.paused) return
        if (this.mode !== "menu") return
        const tiles = [...document.querySelectorAll("#pause-menu .pm-tile")]
        const current = tiles.indexOf(document.activeElement)
        const step = (event.key === "ArrowDown" || event.key === "ArrowRight") ? 1 : -1
        const next = current === -1 ? 0 : (current + step + tiles.length) % tiles.length
        event.preventDefault()
        tiles[next].focus()
    },

    //ESC: pause, or from the game map go back to the menu, from settings go back home, or resume from the menu
    onEscape(event) {
        if (event.key !== "Escape" || event.repeat) return
        if (!this.canUse() || !input.isPauseKeyReady) return
        event.preventDefault()
        input.isPauseKeyReady = false
        setTimeout(function () { input.isPauseKeyReady = true }, 300);
        if (simulation.paused && this.mode === "details") return this.showMenu()
        if (simulation.paused && this.mode === "menu" && this.view === "settings") return this.showHome()
        this.toggle()
    },

    show() {
        this.mode = "menu"
        this.view = "home"
        this.disarmExit()
        document.getElementById("pause-grid-left").style.display = "none"
        document.getElementById("pause-grid-right").style.display = "none"
        document.body.classList.remove("game-map-open")
        document.getElementById("pause-menu").hidden = false //shown first, so the fit below can measure the layout
        this.render()
        this.showView("home")
        clearInterval(this.refreshTimer)
        this.refreshTimer = setInterval(() => this.renderStats(), 250)
    },
    showMenu() { //the game map's back button
        this.show()
    },
    showHome() {
        this.view = "home"
        this.showView("home")
    },
    showSettings() {
        this.view = "settings"
        this.renderSettings()
        this.showView("settings")
    },
    showView(name) {
        document.getElementById("pm-view-home").hidden = name !== "home"
        document.getElementById("pm-view-settings").hidden = name !== "settings"
        document.querySelector("#pause-menu .pm-panel").scrollTop = 0
    },
    showDetails() {
        this.mode = "details"
        this.close(false)
        document.body.classList.add("game-map-open")
        build.generatePauseLeft()
        build.generatePauseRight()
        document.getElementById("pause-grid-left").style.display = "grid"
        document.getElementById("pause-grid-right").style.display = "grid"
    },
    close(resetMode = true) { //build.unPauseGrid() calls this, so any resume hides the menu
        if (resetMode) this.mode = "closed"
        document.getElementById("pause-menu").hidden = true
        clearInterval(this.refreshTimer)
    },

    //exit: first click arms it, second click returns to the title screen, like the other end of a run
    exitGame() {
        if (!this.exitArmed) {
            this.exitArmed = true
            document.getElementById("pm-exit-label").textContent = "Click again to exit"
            document.getElementById("pm-exit-sub").textContent = "Your run ends and returns to title"
            clearTimeout(this.exitTimer)
            this.exitTimer = setTimeout(() => this.disarmExit(), 3000)
            return
        }
        this.disarmExit()
        this.close()
        level.endRun()
    },
    disarmExit() {
        this.exitArmed = false
        clearTimeout(this.exitTimer)
        document.getElementById("pm-exit-label").textContent = "Exit game"
        document.getElementById("pm-exit-sub").textContent = "Return to the title screen"
    },

    esc(text) {
        return String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[ch])
    },
    render() {
        document.getElementById("pm-key-pause").textContent = input.key.pause.replace("Key", "").replace("Digit", "")
        document.getElementById("pm-seed").textContent = Math.initialSeed
        const levelEl = document.getElementById("pm-level")
        if (levelEl && typeof level !== "undefined") {
            const sector = (level.levels && level.levels[level.onLevel]) || "initial"
            levelEl.textContent = `LVL ${level.levelsCleared} · ${String(sector).toUpperCase()}`
        }
        this.renderLoadout()
        this.renderStats()
        if (typeof multiplayer !== "undefined") multiplayer.updatePauseCard()
    },
    renderStats() {
        const pct = v => (v * 100).toFixed(0)
        const tiles = [
            {
                key: "health",
                label: "Health",
                value: pct(m.health),
                sub: `/ ${pct(m.maxHealth)}`,
                bar: m.health / m.maxHealth,
                icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 4.6a5.5 5.5 0 0 0-7.8 0L12 5.2l-.6-.6a5.5 5.5 0 0 0-7.8 7.8l.6.6L12 20.8l7.8-7.8.6-.6a5.5 5.5 0 0 0 0-7.8z"/></svg>`,
            },
            {
                key: "energy",
                label: "Energy",
                value: pct(m.energy),
                sub: `/ ${pct(m.maxEnergy)}`,
                bar: m.energy / m.maxEnergy,
                icon: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4.5 13.5H11L10 22l9.5-11.5H13L13 2z"/></svg>`,
            },
            {
                key: "tech",
                label: "Tech Count",
                value: `${tech.totalCount}`,
                icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12 2 20.5 7 20.5 17 12 22 3.5 17 3.5 7"/><circle cx="12" cy="12" r="2.5"/></svg>`,
            },
            {
                key: "research",
                label: "Research",
                value: `${powerUps.research.count}`,
                icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v5l-5.2 9.4A2 2 0 0 0 6.5 20h11a2 2 0 0 0 1.7-2.6L14 8V3"/></svg>`,
            },
        ]
        document.getElementById("pm-stats").innerHTML = tiles.map(t => `
            <div class="pm-stat pm-stat-${t.key}">
                <span class="pm-stat-icon" aria-hidden="true">${t.icon}</span>
                <div class="pm-stat-body">
                    <div class="pm-stat-value">${t.value}${t.sub ? ` <span class="pm-stat-sub">${t.sub}</span>` : ""}</div>
                    <div class="pm-stat-label">${t.label}</div>
                </div>
                ${t.bar !== undefined ? `<div class="pm-bar"><i style="width:${Math.max(0, Math.min(100, t.bar * 100)).toFixed(0)}%"></i></div>` : ""}
            </div>`).join("")
        this.renderFps()
    },
    renderFps() {
        const fps = Math.max(0, Math.round((typeof simulation !== "undefined" && simulation.currentFps) || 60))
        const isOn = Boolean(typeof localSettings !== "undefined" && localSettings.showFPS)
        const liveEl = document.getElementById("pm-fps-live")
        if (liveEl) liveEl.textContent = `${fps}`
        const setLiveEl = document.getElementById("pm-fps-settings-live")
        if (setLiveEl) setLiveEl.textContent = `${fps}`
        const chip = document.getElementById("pm-fps-toggle")
        if (chip) {
            chip.classList.toggle("is-on", isOn)
            chip.setAttribute("aria-pressed", isOn ? "true" : "false")
        }
        const stateEl = document.getElementById("pm-fps-state")
        if (stateEl) stateEl.textContent = isOn ? "ON" : "OFF"
        const pauseClassic = document.getElementById("pause-fps-live")
        if (pauseClassic) pauseClassic.textContent = `${fps}`
    },
    renderLoadout() {
        const field = m.fieldUpgrades[m.fieldMode]
        const gunNames = b.inventory.map(i => b.guns[i].name)
        const owned = tech.tech.filter(t => t.count > 0 && !t.isInstant)
        const ownedNames = owned.map(t => t.name).join(", ")
        const rows = [
            { title: "Field", text: field.name, sub: "ACTIVE" },
            { title: "Weapons", text: gunNames.length ? gunNames.join(", ") : "None equipped yet", sub: `${gunNames.length} EQUIPPED` },
            { title: "Tech", text: ownedNames || "None collected yet", sub: `${owned.length} ACTIVE` },
        ]
        document.getElementById("pm-loadout").innerHTML = `
            <div class="pm-info-head">
                <span class="pm-info-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></span>
                <div class="pm-info-head-copy">
                    <div class="pm-info-heading">RUN LOADOUT</div>
                    <div class="pm-info-caption">Active field, weapons &amp; tech</div>
                </div>
            </div>
            <div class="pm-info-list">
                ${rows.map(c => `
                    <div class="pm-info-card" title="${this.esc(c.text)}">
                        <div class="pm-info-row-top">
                            <span class="pm-info-title">${this.esc(c.title)}</span>
                            <span class="pm-info-sub">${this.esc(c.sub)}</span>
                        </div>
                        <div class="pm-info-text">${this.esc(c.text)}</div>
                    </div>`).join("")}
            </div>`
    },
    renderSettings() {
        document.getElementById("pm-hide-hud").checked = localSettings.isHideHUD
        document.getElementById("pm-show-num").checked = localSettings.showDmgNumbers
        document.getElementById("pm-line-of-sight").checked = localSettings.isLineOfSight
        document.getElementById("pm-backdrop").checked = !localSettings.isBackdropOff
        const showFpsEl = document.getElementById("pm-show-fps")
        if (showFpsEl) showFpsEl.checked = Boolean(localSettings.showFPS)
        this.renderFps()
        const select = document.getElementById("pm-fps")
        if (!select.options.length) {
            select.innerHTML = build.fpsOptions.map(([value, text]) => `<option value="${value}">${text}</option>`).join("")
        }
        select.value = String(localSettings.fpsCapDefault)
        const lightSelect = document.getElementById("pm-lighting")
        if (lightSelect) {
            if (!lightSelect.options.length) {
                lightSelect.innerHTML = build.lightingOptions.map(([value, text]) => `<option value="${value}">${text}</option>`).join("")
            }
            lightSelect.value = String(localSettings.lightingQuality || "high")
        }
        const texSelect = document.getElementById("pm-texture")
        if (texSelect) {
            if (!texSelect.options.length) {
                texSelect.innerHTML = build.textureOptions.map(([value, text]) => `<option value="${value}">${text}</option>`).join("")
            }
            texSelect.value = String(localSettings.textureQuality || "high")
        }
    },

    init() {
        document.getElementById("pm-resume").addEventListener("click", () => this.resume())
        document.getElementById("pm-details").addEventListener("click", () => this.showDetails())
        document.getElementById("pm-settings-open").addEventListener("click", () => this.showSettings())
        document.getElementById("pm-settings-back").addEventListener("click", () => this.showHome())
        document.getElementById("pm-exit").addEventListener("click", () => this.exitGame())
        document.getElementById("pm-hide-hud").addEventListener("change", () => { build.hideHUD(); this.renderSettings() })
        document.getElementById("pm-show-num").addEventListener("change", () => { build.showDmgNumbers(); this.renderSettings() })
        document.getElementById("pm-line-of-sight").addEventListener("change", () => { build.lineOfSight(); this.renderSettings() })
        document.getElementById("pm-backdrop").addEventListener("change", (event) => {
            localSettings.isBackdropOff = !event.target.checked
            if (localSettings.isAllowed) localStorage.setItem("localSettings", JSON.stringify(localSettings)); //update local storage
            levelBackdrop.setOff(localSettings.isBackdropOff)
        })
        document.getElementById("pm-fps-toggle")?.addEventListener("click", () => { build.showFPS(); this.renderSettings() })
        document.getElementById("pm-show-fps")?.addEventListener("change", () => { build.showFPS(); this.renderSettings() })
        document.getElementById("pm-fps").addEventListener("change", (event) => { build.setFpsCap(event.target.value); event.target.blur() })
        document.getElementById("pm-lighting")?.addEventListener("change", (event) => { build.setLightingQuality(event.target.value); event.target.blur() })
        document.getElementById("pm-texture")?.addEventListener("change", (event) => { build.setTextureQuality(event.target.value); event.target.blur() })
        //capture phase: runs before a search box blurs itself on ESC, so it still knows the key was typed into a text field
        window.addEventListener("keydown", (event) => { this.wasTypingAtKey = event.key === "Escape" && this.isTextFieldFocused() }, true)
        window.addEventListener("keydown", (event) => this.onEscape(event))
        //arrow keys move between the tiles while the menu is open
        window.addEventListener("keydown", (event) => this.onArrow(event))
    },
}
pauseMenu.init()
