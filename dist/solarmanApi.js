"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SolarmanApi = void 0;
const axios_1 = __importDefault(require("axios"));
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs"));
class SolarmanApi {
    constructor(email, password, plantId, log, preToken, statePath) {
        this.email = email;
        this.password = password;
        this.log = log;
        this.token = '';
        this.tokenExpiry = 0;
        this.plantId = plantId;
        this.preToken = preToken || '';
        this.statePath = process.env.SOLARMAN_STATE || statePath ||
            '/var/lib/homebridge/.solarman_token_state.json';
        this.client = axios_1.default.create({
            baseURL: 'https://globalpro.solarmanpv.com',
            timeout: 30000,
            headers: { 'Content-Type': 'application/json' },
        });
        // Interceptor: inject token as query parameter on every request
        this.client.interceptors.request.use((config) => {
            if (this.token && !config.url?.includes('/oauth-s/')) {
                config.params = config.params || {};
                config.params.token = this.token;
                config.headers = config.headers || {};
                config.headers['Authorization'] = 'Bearer ' + this.token;
            }
            return config;
        });
    }
    hashPassword(pwd) {
        return crypto.createHash('sha256').update(pwd).digest('hex');
    }
    expFromJwt(tok) {
        try {
            const p = tok.split('.')[1];
            const d = JSON.parse(Buffer.from(p, 'base64').toString('utf8'));
            return d.exp ? d.exp * 1000 : 0;
        }
        catch {
            return 0;
        }
    }
    loadState() {
        try {
            return JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
        }
        catch {
            return null;
        }
    }
    saveState(access, refresh) {
        try {
            const st = this.loadState() || {};
            st.access_token = access;
            if (refresh) {
                st.refresh_token = refresh;
            }
            st.renewed_at = Math.floor(Date.now() / 1000);
            const tmp = this.statePath + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(st, null, 2), { mode: 0o600 });
            fs.renameSync(tmp, this.statePath);
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.log.warn('[Solarman] Could not persist token state:', msg);
        }
    }
    async refreshWithToken() {
        const st = this.loadState();
        const rtok = st && st.refresh_token;
        if (!rtok) {
            return false;
        }
        try {
            const body = new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: rtok,
                client_id: 'test',
            });
            const res = await axios_1.default.post('https://globalpro.solarmanpv.com/oauth2-s/oauth/token', body.toString(), { timeout: 30000, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
            const at = res.data && res.data.access_token;
            if (!at || at.length < 500) {
                return false;
            }
            // The refresh_token ROTATES on each use: persist the new one immediately
            this.saveState(at, res.data.refresh_token);
            this.token = at;
            this.tokenExpiry = this.expFromJwt(at) || (Date.now() + 86400000);
            this.log.info('[Solarman] Token refreshed via refresh_token, valid until', new Date(this.tokenExpiry).toISOString());
            return true;
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.log.warn('[Solarman] refresh_token flow failed:', msg);
            return false;
        }
    }
    async login(forceOAuth = false) {
        // 1) Preferred: renew via refresh_token (no bridge restart needed)
        if (await this.refreshWithToken()) {
            return;
        }
        // 2) Pre-configured token, only while still valid
        if (this.preToken && !forceOAuth) {
            const exp = this.expFromJwt(this.preToken);
            if (!exp || exp > Date.now() + 300000) {
                this.token = this.preToken;
                this.tokenExpiry = exp || (Date.now() + 86400000);
                this.log.info('[Solarman] Using pre-configured token');
                return;
            }
            this.log.warn('[Solarman] Pre-configured token expired, falling back to OAuth');
        }
        try {
            this.log.info('[Solarman] Attempting login to globalpro.solarmanpv.com...');
            const res = await this.client.post('/oauth-s/oauth/token', null, {
                params: {
                    grant_type: 'mdc_password',
                    username: this.email,
                    clear_text_pwd: this.password,
                    password: this.hashPassword(this.password),
                    identity_type: 2,
                    client_id: 'test',
                    mdc: 'FOREIGN_1',
                },
            });
            this.token = res.data.access_token;
            this.tokenExpiry = Date.now() + (res.data.expires_in || 86400) * 1000;
            this.log.info('[Solarman] Authenticated successfully, token length:', this.token?.length, 'expires in:', Math.round((this.tokenExpiry - Date.now()) / 1000), 's');
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.log.error('[Solarman] Login failed -', msg);
            throw e;
        }
    }
    async ensureAuth() {
        if (!this.token || Date.now() > this.tokenExpiry - 300000) {
            await this.login();
        }
    }
    async getPlantId() {
        if (this.plantId)
            return this.plantId;
        await this.ensureAuth();
        const res = await this.client.post('/maintain-s/operating/station/search', { page: 1, size: 10 });
        const plants = res.data?.data;
        if (!plants || plants.length === 0) {
            throw new Error('No plants found in SOLARMAN account');
        }
        this.plantId = plants[0].id;
        this.log.info('[Solarman] Auto-detected plant:', plants[0].name, '(ID:', this.plantId, ')');
        return this.plantId;
    }
    async getData() {
        return this._getDataInner().catch(async (e) => {
            if (axios_1.default.isAxiosError(e) && e.response?.status === 401) {
                this.log.warn('[Solarman] Token expired (401), re-authenticating with OAuth...');
                this.token = '';
                this.tokenExpiry = 0;
                this.plantId = undefined;
                await this.login(true);
                return this._getDataInner();
            }
            throw e;
        });
    }
    async _getDataInner() {
        this.log.info("[Solarman] _getDataInner using token length:", this.token?.length, "plantId:", this.plantId);
        await this.ensureAuth();
        const plantId = await this.getPlantId();
        const res = await this.client.post('/maintain-s/operating/station/search', { page: 1, size: 10 });
        const plant = res.data?.data?.[0];
        if (!plant) {
            throw new Error('Plant not found: ' + plantId);
        }
        // Real values from API
        const gen = plant.generationPower || 0;
        const use = plant.usePower || 0;
        // v1.2.5: flujo en tiempo real medido (mismo dato que la web de SOLARMAN).
        // wirePower: positivo = vertiendo a red, negativo = comprando de red.
        let rt = null;
        try {
            const r2 = await this.client.get('/maintain-s/fast/system/' + plantId);
            if (r2.data && typeof r2.data.generationPower === 'number')
                rt = r2.data;
        }
        catch (e) {
            this.log.warn('[Solarman] fast/system no disponible, uso el calculo aproximado:', String(e?.message || e));
        }
        if (rt) {
            const wire = rt.wirePower || 0;
            const charge = Math.abs(rt.chargePower || 0);
            const discharge = Math.abs(rt.dischargePower || 0);
            return {
                generationPower: rt.generationPower || 0,
                usePower: rt.usePower || 0,
                batterySoc: (typeof rt.batterySoc === 'number') ? rt.batterySoc : (plant.batterySoc || 0),
                buyPower: Math.abs(rt.buyPower || 0),
                gridPower: wire > 0 ? wire : 0,
                batteryPower: Math.abs(rt.batteryPower || (charge - discharge)),
                chargePower: charge,
                dischargePower: discharge,
                purchasePower: wire < 0 ? Math.abs(wire) : 0,
                irradiateIntensity: plant.irradiateIntensity || 0,
            };
        }
        // Fallback (v1.2.4): calculo aproximado a partir del resumen de la planta
        const grid = plant.gridPower || 0; // positive=exporting, negative=importing
        const soc = plant.batterySoc || 0;
        // Calculate battery power: gen - use - grid
        // Positive = charging, negative = discharging
        const batCalc = gen - use - grid;
        return {
            generationPower: gen,
            usePower: use,
            batterySoc: soc,
            buyPower: plant.buyPower || 0,
            gridPower: grid,
            batteryPower: Math.abs(batCalc), // absolute battery power (see charge/discharge for direction)
            chargePower: batCalc > 0 ? batCalc : 0,
            dischargePower: batCalc < 0 ? Math.abs(batCalc) : 0,
            purchasePower: grid < 0 ? Math.abs(grid) : 0, // importing from grid
            irradiateIntensity: plant.irradiateIntensity || 0,
        };
    }
}
exports.SolarmanApi = SolarmanApi;