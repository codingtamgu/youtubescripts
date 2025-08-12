const express = require('express');
const puppeteer = require('puppeteer');
const cors = require('cors');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// 헬스 체크
app.get('/', (req, res) => {
    res.json({ 
        status: 'YouTube Subtitle Extractor API',
        version: '1.0.0',
        endpoints: ['/extract-subtitles']
    });
});

// 자막 추출 엔드포인트
app.post('/extract-subtitles', async (req, res) => {
    const { url } = req.body;
    
    if (!url || !url.includes('youtube.com/watch')) {
        return res.status(400).json({
            success: false,
            error: '유효한 YouTube URL이 필요합니다.'
        });
    }
    
    let browser;
    
    try {
        console.log(`자막 추출 시작: ${url}`);
        
        browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--no-first-run',
                '--no-zygote',
                '--disable-gpu'
            ]
        });
        
        const page = await browser.newPage();
        
        // User Agent 설정
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36');
        
        // 페이지 로드
        console.log('페이지 로드 중...');
        await page.goto(url, { 
            waitUntil: 'networkidle0', 
            timeout: 30000 
        });
        
        // 페이지 제목 가져오기
        const title = await page.title();
        
        // 자막 버튼 찾기 및 클릭
        let subtitlesFound = false;
        
        try {
            console.log('자막 버튼 찾는 중...');
            
            // 다양한 자막 버튼 선택자들
            const buttonSelectors = [
                'button[aria-label*="transcript"]',
                'button[aria-label*="Transcript"]',
                'button[title*="transcript"]',
                'button[title*="Transcript"]',
                '[data-testid="transcript-button"]',
                'ytd-video-description-transcript-section-renderer button'
            ];
            
            for (const selector of buttonSelectors) {
                try {
                    await page.waitForSelector(selector, { timeout: 3000 });
                    await page.click(selector);
                    console.log('자막 버튼 클릭 성공');
                    await page.waitForTimeout(2000);
                    subtitlesFound = true;
                    break;
                } catch (e) {
                    continue;
                }
            }
            
        } catch (error) {
            console.log('자막 버튼을 찾을 수 없음');
        }
        
        // 자막 텍스트 추출
        let subtitleText = '';
        
        if (subtitlesFound) {
            try {
                // 자막 패널이 로드될 때까지 대기
                await page.waitForSelector('ytd-transcript-renderer', { timeout: 5000 });
                
                // 자막 텍스트 추출
                subtitleText = await page.evaluate(() => {
                    const transcriptElements = document.querySelectorAll(
                        'ytd-transcript-segment-renderer, ' +
                        '[class*="transcript"] span, ' +
                        'ytd-transcript-renderer .segment-text'
                    );
                    
                    let text = '';
                    transcriptElements.forEach(element => {
                        const content = element.textContent?.trim();
                        if (content && content.length > 1) {
                            text += content + '\n';
                        }
                    });
                    
                    return text.trim();
                });
                
            } catch (error) {
                console.log('자막 텍스트 추출 실패:', error.message);
            }
        }
        
        // 자막을 직접 추출할 수 없으면 페이지 소스에서 captionTracks 찾기
        if (!subtitleText) {
            console.log('페이지 소스에서 자막 데이터 찾는 중...');
            
            const content = await page.content();
            const captionMatch = content.match(/"captionTracks":\[(.*?)\]/);
            
            if (captionMatch) {
                try {
                    const captionData = JSON.parse('[' + captionMatch[1] + ']');
                    
                    if (captionData.length > 0) {
                        const captionUrl = captionData[0].baseUrl;
                        
                        // 자막 XML 다운로드
                        const captionPage = await browser.newPage();
                        await captionPage.goto(captionUrl);
                        const xmlContent = await captionPage.content();
                        
                        // XML 파싱
                        subtitleText = parseXMLSubtitles(xmlContent);
                        
                        await captionPage.close();
                    }
                } catch (e) {
                    console.log('captionTracks 파싱 실패:', e.message);
                }
            }
        }
        
        const result = {
            success: true,
            title: title.replace(' - YouTube', ''),
            url: url,
            subtitles: subtitleText || '',
            hasSubtitles: subtitleText.length > 0,
            extractedAt: new Date().toISOString()
        };
        
        console.log('추출 완료:', result.hasSubtitles ? '자막 있음' : '자막 없음');
        res.json(result);
        
    } catch (error) {
        console.error('오류:', error.message);
        res.status(500).json({
            success: false,
            error: error.message
        });
    } finally {
        if (browser) {
            await browser.close();
        }
    }
});

// XML 자막 파싱 함수
function parseXMLSubtitles(xmlContent) {
    try {
        const textMatches = xmlContent.match(/<text[^>]*>(.*?)<\/text>/g);
        if (!textMatches) return '';
        
        let subtitles = '';
        textMatches.forEach(match => {
            const textContent = match.replace(/<[^>]*>/g, '').trim();
            if (textContent) {
                subtitles += textContent + '\n';
            }
        });
        
        return subtitles.trim();
    } catch (error) {
        return '';
    }
}

app.listen(port, () => {
    console.log(`YouTube Subtitle Extractor API running on port ${port}`);
});
