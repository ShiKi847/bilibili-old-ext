let networkMocked = false;

/** 模拟APP端取流 */
export function networkMock() {
    if (!networkMocked) {
        networkMocked = true;
        GM.modifyRequestheader('.m4s?', {
            'user-agent': 'Bilibili Freedoooooom/MarkII',
            referer: undefined
        });
        GM.modifyRequestheader('.flv?', {
            'user-agent': 'Bilibili Freedoooooom/MarkII',
            referer: undefined
        });
    }
}
