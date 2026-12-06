import { Logger } from 'homebridge';
export interface SolarData {
    generationPower: number;
    usePower: number;
    batterySoc: number;
    buyPower: number;
    gridPower: number;
    batteryPower: number;
    chargePower: number;
    dischargePower: number;
    purchasePower: number;
    irradiateIntensity: number;
}
export declare class SolarmanApi {
    private readonly email;
    private readonly password;
    private readonly log;
    private client;
    private token;
    private tokenExpiry;
    private plantId;
    private preToken;
    private statePath;
    constructor(email: string, password: string, plantId: number | undefined, log: Logger, preToken?: string, statePath?: string);
    private hashPassword;
    private expFromJwt;
    private loadState;
    private saveState;
    private refreshWithToken;
    login(forceOAuth?: boolean): Promise<void>;
    private ensureAuth;
    private getPlantId;
    getData(): Promise<SolarData>;
    private _getDataInner;
}