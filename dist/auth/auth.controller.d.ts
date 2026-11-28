import type { Response } from 'express';
import { AuthService } from "./auth.service";
import { ChangePasswordDto, LoginDto, RefreshTokenDto, UpdateProfileDto } from "./dto/auth.dto";
export declare class AuthController {
    private readonly authService;
    constructor(authService: AuthService);
    private setAuthCookies;
    private clearAuthCookies;
    login(dto: LoginDto, req: any, res: Response): Promise<{
        success: boolean;
    }>;
    refresh(dto: RefreshTokenDto, req: any, res: Response): Promise<{
        success: boolean;
    }>;
    logout(req: any, res: Response): Promise<{
        success: boolean;
    }>;
    googleLogin(redirect: string | undefined, res: Response): void;
    googleCallback(code: string, state: string, req: any, res: Response): Promise<void>;
    getProfile(userId: string): Promise<{
        id: string;
        email: string;
        name: string | null;
        avatarUrl: string | null;
        role: import("@prisma/client").$Enums.RoleType;
        authProvider: import("@prisma/client").$Enums.AuthProvider;
        isActive: boolean;
        createdAt: Date;
        providerId: string | null;
        permissions: string[];
        roles: ({
            permissions: ({
                permission: {
                    name: string;
                    id: string;
                    code: string;
                    group: string | null;
                };
            } & {
                roleId: string;
                permissionId: string;
            })[];
        } & {
            updatedAt: Date;
            name: string;
            id: string;
            createdAt: Date;
            description: string | null;
            isSystem: boolean;
        })[];
        guideProfile: {
            type: import("@prisma/client").$Enums.GuideType;
        } | null;
        driverProfile: {
            type: import("@prisma/client").$Enums.DriverType;
            licenseNumber: string;
        } | null;
        provider: {
            id: string;
            name: string;
            isCompany: boolean;
        } | null;
    }>;
    updateProfile(userId: string, dto: UpdateProfileDto): Promise<{
        id: string;
        email: string;
        name: string | null;
        avatarUrl: string | null;
        role: import("@prisma/client").$Enums.RoleType;
        authProvider: import("@prisma/client").$Enums.AuthProvider;
        isActive: boolean;
        createdAt: Date;
        providerId: string | null;
        permissions: string[];
        roles: ({
            permissions: ({
                permission: {
                    name: string;
                    id: string;
                    code: string;
                    group: string | null;
                };
            } & {
                roleId: string;
                permissionId: string;
            })[];
        } & {
            updatedAt: Date;
            name: string;
            id: string;
            createdAt: Date;
            description: string | null;
            isSystem: boolean;
        })[];
        guideProfile: {
            type: import("@prisma/client").$Enums.GuideType;
        } | null;
        driverProfile: {
            type: import("@prisma/client").$Enums.DriverType;
            licenseNumber: string;
        } | null;
        provider: {
            id: string;
            name: string;
            isCompany: boolean;
        } | null;
    }>;
    changePassword(userId: string, dto: ChangePasswordDto): Promise<{
        message: string;
    }>;
    userInfo(req: any): any;
}
