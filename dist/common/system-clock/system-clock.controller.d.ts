export declare class SystemClockController {
    time(): {
        now: string;
        epochMs: number;
        offsetMs: number;
        fake: boolean;
        timezone: string;
    };
    setTime(body: {
        now?: string | null;
        clear?: boolean;
    }): {
        ok: boolean;
        reason: string;
        now?: undefined;
        epochMs?: undefined;
        offsetMs?: undefined;
        fake?: undefined;
    } | {
        ok: boolean;
        now: string;
        epochMs: number;
        offsetMs: number;
        fake: boolean;
        reason?: undefined;
    };
}
