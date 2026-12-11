/* wwEditor:start */
import './components/Configuration/SettingsEdit.vue';
import './components/Configuration/SettingsSummary.vue';
import './components/Actions/UpdateTokens.vue';
/* wwEditor:end */
import { UserManager, WebStorageStateStore, InMemoryWebStorage, Global } from 'oidc-client';
import Cookies from 'js-cookie';

function removeUserCookies(key) {
    for (const suffix of ['', '.access_token', '.id_token', '.refresh_token', '.user_data']) {
        Cookies.remove(key + suffix, { path: '/' });
    }
}

/* wwEditor:start */
// The canvas origin is not among the origins the project's provider allows. The SDK's discovery, key, token and
// profile requests leave from the editor's origin instead, which the provider already allows, as before isolation.
function editorRequests(pluginId) {
    return class EditorRequest {
        headers = {};
        status = 0;
        statusText = '';
        responseText = '';
        contentType = null;
        open(method, url) {
            this.method = method;
            this.url = url;
        }
        setRequestHeader(name, value) {
            this.headers[name] = value;
        }
        getResponseHeader(name) {
            return name.toLowerCase() === 'content-type' ? this.contentType : null;
        }
        send(body) {
            wwLib.editor
                .providerFetch(pluginId, this.url, {
                    method: this.method,
                    headers: this.headers,
                    body: body ?? undefined,
                })
                .then(async response => {
                    this.status = response.status;
                    this.statusText = response.statusText;
                    this.contentType = response.headers.get('Content-Type');
                    this.responseText = await response.text();
                    this.onload?.();
                })
                .catch(() => this.onerror?.());
        }
    };
}
/* wwEditor:end */

export default {
    client: null,
    _loadGeneration: 0,
    /* wwEditor:start */
    async onPreviewSettingsChanged(publicData) {
        await this._onLoad({ publicData });
        // A cleared issuer or client ID disconnects this preview. Old SDK
        // callbacks already use the load generation to guard storage writes.
        if (!publicData.domain || !publicData.clientId) this.client = null;
        const client = this.client;
        const user = client ? await client.getUser() : null;
        if (this.client !== client) return;
        wwLib.wwVariable.updateValue(`${this.id}-user`, user);
        wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, !!user);
    },
    /* wwEditor:end */
    /*=============================================m_ÔÔ_m=============================================\
        Plugin API
    \================================================================================================*/
    async _onLoad(settings) {
        await this.load(
            settings.publicData.domain,
            settings.publicData.clientId,
            settings.publicData.scope,
            settings.publicData.responseType,
            settings.publicData.disableAutoRefresh,
            settings.publicData.afterSignInPageId,
            settings.publicData.afterNotSignInPageId,
            settings.publicData.tokenStorage
        );
    },
    async _initAuth() {
        try {
            await this.client.signinCallback();
        } catch (err) {}
        try {
            await this.client.signoutCallback();
        } catch (err) {}
        await this.fetchUser();
    },
    /*=============================================m_ÔÔ_m=============================================\
        Auth API
    \================================================================================================*/
    /*=============================================m_ÔÔ_m=============================================\
        OpenID API
    \================================================================================================*/
    async load(
        domain,
        clientId,
        scope,
        responseType,
        disableAutoRefresh,
        afterSignInPageId,
        afterNotSignInPageId,
        tokenStorage
    ) {
        try {
            this.client?.stopSilentRenew();
            const generation = ++this._loadGeneration;
            if (!domain || !clientId) return;
            let userStorage = tokenStorage === 'memory' ? new InMemoryWebStorage() : null;
            const userKey = `oidc.user:${domain}:${clientId}`;
            if (userStorage) removeUserCookies(userKey);
            /* wwEditor:start */
            // The canvas keeps the test app's session in its own storage through frame
            // reloads in this tab. Switching to memory clears only this client.
            if (wwLib.editor?.isolatedCanvas) {
                if (userStorage) window.sessionStorage.removeItem(userKey);
                else userStorage = window.sessionStorage;
                if (wwLib.editor.providerFetch) Global.setXMLHttpRequest(editorRequests(this.id));
            }
            /* wwEditor:end */
            const base = wwLib.useBaseTag() ? wwLib.getBaseTag().slice(0, -1) : '';

            const loginRedirectTo = wwLib.manager
                ? `${window.location.origin}/${afterSignInPageId}`
                : `${window.location.origin}${base}${wwLib.wwPageHelper.getPagePath(afterSignInPageId)}`;
            const logoutRedirectTo = wwLib.manager
                ? `${window.location.origin}/${afterNotSignInPageId}`
                : `${window.location.origin}${base}${wwLib.wwPageHelper.getPagePath(afterNotSignInPageId)}`;

            let previewRedirects = {};
            /* wwEditor:start */
            if (wwLib.editor?.openEmbeddedAuthPopup) {
                const popup = window.location.origin + '/auth/preview/popup';
                const legacyCallback = wwLib.editor.embeddedAuthCallback;
                previewRedirects = {
                    popup_redirect_uri: legacyCallback?.(afterSignInPageId) || popup,
                    popup_post_logout_redirect_uri: legacyCallback?.(afterNotSignInPageId) || popup,
                    popupNavigator: {
                        prepare() {
                            const window = wwLib.editor.openEmbeddedAuthPopup();
                            return Promise.resolve({
                                navigate: ({ url }) => window.navigate(url),
                                close: window.close,
                            });
                        },
                    },
                };
            }
            /* wwEditor:end */
            this.client = new UserManager({
                authority: domain,
                client_id: clientId,
                redirect_uri: loginRedirectTo,
                post_logout_redirect_uri: logoutRedirectTo,
                ...previewRedirects,
                scope: scope || 'openid',
                response_type: responseType || 'id_token',
                loadUserInfo: true,
                automaticSilentRenew: !disableAutoRefresh,
                userStore: new WebStorageStateStore({
                    store: {
                        getItem: key => {
                            if (generation !== this._loadGeneration) return null;
                            if (userStorage) return userStorage.getItem(key);
                            const cookie = Cookies.get(key);
                            if (cookie) return cookie;

                            if (!cookie) {
                                const cookieAccessToken = Cookies.get(key + '.access_token');
                                if (!cookieAccessToken) return null;

                                const cookieIdToken = Cookies.get(key + '.id_token');
                                const cookieRefreshToken = Cookies.get(key + '.refresh_token');
                                const cookieUserData = Cookies.get(key + '.user_data');

                                return JSON.stringify({
                                    access_token: cookieAccessToken === 'null' ? null : cookieAccessToken,
                                    id_token: cookieIdToken === 'null' ? null : cookieIdToken,
                                    refresh_token: cookieRefreshToken === 'null' ? null : cookieRefreshToken,
                                    ...JSON.parse(cookieUserData),
                                });
                            }

                            return null;
                        },
                        setItem: (key, value) => {
                            if (generation !== this._loadGeneration) return;
                            if (userStorage) {
                                userStorage.setItem(key, value);
                            } else if (value.length < 3000) {
                                Cookies.set(key, value, { secure: true, path: '/' });
                            } else {
                                const { access_token, id_token, refresh_token, ...rest } = JSON.parse(value);
                                Cookies.set(key + '.access_token', access_token || null, { secure: true, path: '/' });
                                Cookies.set(key + '.id_token', id_token || null, { secure: true, path: '/' });
                                Cookies.set(key + '.refresh_token', refresh_token || null, { secure: true, path: '/' });
                                Cookies.set(key + '.user_data', JSON.stringify(rest), { secure: true, path: '/' });
                            }
                            this.fetchUser();
                        },
                        removeItem: key => {
                            if (generation !== this._loadGeneration) return;
                            if (userStorage) return userStorage.removeItem(key);
                            removeUserCookies(key);
                        },
                    },
                }),
            });
            if (!this.client) throw new Error('Invalid OpenID Auth configuration.');
        } catch (err) {
            this.client = null;
            wwLib.wwLog.error(err);
            /* wwEditor:start */
            wwLib.wwNotification.open({ text: 'Invalid OpenID Auth configuration.', color: 'red' });
            /* wwEditor:end */
        }
    },
    async fetchUser() {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');

        try {
            const user = await this.client.getUser();
            if (!user) throw new Error('No user authenticated.');
            wwLib.wwVariable.updateValue(`${this.id}-user`, user);
            wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, true);
            return user;
        } catch (err) {
            wwLib.wwVariable.updateValue(`${this.id}-user`, null);
            wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, false);
            throw err;
        }
    },
    async loginWithPopup() {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');
        /* wwEditor:start */
        const generation = this._loadGeneration;
        /* wwEditor:end */
        await this.client.signinPopup();
        /* wwEditor:start */
        if (wwLib.editor?.openEmbeddedAuthPopup && generation !== this._loadGeneration) return;
        /* wwEditor:end */
        const user = await this.fetchUser();
        /* wwFront:start */
        const pagePath = wwLib.wwPageHelper.getPagePath(this.settings.publicData.afterSignInPageId);
        wwLib.wwApp.goTo(pagePath);
        /* wwFront:end */
        /* wwEditor:start */
        if (!wwLib.editor?.openEmbeddedAuthPopup || generation === this._loadGeneration)
            wwLib.wwApp.goTo(this.settings.publicData.afterSignInPageId);
        /* wwEditor:end */
        return user;
    },
    async loginWithRedirect() {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');

        /* wwEditor:start */
        if (wwLib.editor?.openEmbeddedAuthPopup) return this.loginWithPopup();
        /* wwEditor:end */
        return await this.client.signinRedirect();
    },
    async logoutWithPopup() {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');
        /* wwEditor:start */
        const generation = this._loadGeneration;
        /* wwEditor:end */
        try {
            await this.client.signoutPopup();
        } catch (err) {
            wwLib.wwLog.error(err);
        }
        /* wwEditor:start */
        if (wwLib.editor?.openEmbeddedAuthPopup && generation !== this._loadGeneration) return;
        /* wwEditor:end */
        wwLib.wwVariable.updateValue(`${this.id}-user`, null);
        wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, false);

        /* wwFront:start */
        wwLib.wwApp.goTo(wwLib.wwPageHelper.getPagePath(this.settings.publicData.afterNotSignInPageId));
        /* wwFront:end */
        /* wwEditor:start */
        wwLib.wwApp.goTo(this.settings.publicData.afterNotSignInPageId);
        /* wwEditor:end */
    },
    async logoutWithRedirect() {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');
        /* wwEditor:start */
        if (wwLib.editor?.openEmbeddedAuthPopup) return this.logoutWithPopup();
        /* wwEditor:end */
        try {
            await this.client.signoutRedirect();
        } catch (err) {
            wwLib.wwLog.error(err);
            wwLib.wwVariable.updateValue(`${this.id}-user`, null);
            wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, false);

            /* wwFront:start */
            wwLib.wwApp.goTo(wwLib.wwPageHelper.getPagePath(this.settings.publicData.afterNotSignInPageId));
            /* wwFront:end */
            /* wwEditor:start */
            wwLib.wwApp.goTo(this.settings.publicData.afterNotSignInPageId);
            /* wwEditor:end */
        }
    },
    updateTokens({ accessToken, idToken, refreshToken }) {
        if (!this.client) throw new Error('Invalid OpenID Auth configuration.');
        const key = this.client._userStore._prefix + this.client._userStoreKey;
        const cookie = JSON.parse(this.client._userStore._store.getItem(key) || '{}');
        if (idToken) cookie.id_token = idToken;
        if (accessToken) cookie.access_token = accessToken;
        if (refreshToken) cookie.refresh_token = refreshToken;
        this.client._userStore._store.setItem(key, JSON.stringify(cookie));
    },
};
